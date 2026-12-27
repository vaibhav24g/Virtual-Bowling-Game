(function (global) {
  "use strict";

  const { LANE, BALL_PROFILES, predictBallPath } = global.BowlingPhysics3D;

  class BowlingRenderer3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.cameraMode = "follow"; // "follow" | "broadcast" | "low"

      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: "high-performance"
      });
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.15;
      this.renderer.outputEncoding = THREE.sRGBEncoding;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color("#060a14");
      this.scene.fog = new THREE.FogExp2("#060a14", 0.022);

      this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 80);
      this.camPos = new THREE.Vector3(0, 1.1, 3.25);
      this.camLook = new THREE.Vector3(0, 0.16, -10.0);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      this.pinMeshes = new Map();
      this.ballMesh = null;
      this.ballMaterials = {};
      this.particles = [];
      this.sweepMesh = null;
      this.aimGroup = new THREE.Group();
      this.trailLine = null;
      this.powerRing = null;
      this.aimArrow = null;
      this.pullTether = null;
      this._raycaster = new THREE.Raycaster();
      this._ballScale = 1.0;

      this._buildLighting();
      this._buildAlleyEnvironment();
      this._buildBallAssets();
      this._buildAimVisuals();
      this.resize();
    }

    resize() {
      const parent = this.canvas.parentElement;
      const w = Math.max(320, parent ? parent.clientWidth : this.canvas.clientWidth || 960);
      const h = Math.max(260, parent ? parent.clientHeight : this.canvas.clientHeight || 540);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    setCameraMode(mode) {
      this.cameraMode = mode;
    }

    _buildLighting() {
      const hemi = new THREE.HemisphereLight("#93c5fd", "#0f172a", 0.55);
      this.scene.add(hemi);

      // Warm overhead alley lighting casting soft shadows
      const mainSpot = new THREE.SpotLight("#fff7ed", 1.85, 32, Math.PI / 3.8, 0.45, 1.0);
      mainSpot.position.set(1.6, 5.2, -4.5);
      mainSpot.target.position.set(0, 0, -10);
      mainSpot.castShadow = true;
      mainSpot.shadow.mapSize.set(1024, 1024);
      mainSpot.shadow.camera.near = 1;
      mainSpot.shadow.camera.far = 26;
      mainSpot.shadow.bias = -0.0005;
      this.scene.add(mainSpot);
      this.scene.add(mainSpot.target);

      // Dedicated pin deck dramatic spotlight
      const pinSpot = new THREE.SpotLight("#ffffff", 2.3, 16, Math.PI / 5, 0.35, 1.1);
      pinSpot.position.set(0, 4.2, -16.8);
      pinSpot.target.position.set(0, 0.15, -18.7);
      pinSpot.castShadow = true;
      pinSpot.shadow.mapSize.set(1024, 1024);
      pinSpot.shadow.camera.near = 1;
      pinSpot.shadow.camera.far = 10;
      pinSpot.shadow.bias = -0.0004;
      this.scene.add(pinSpot);
      this.scene.add(pinSpot.target);

      // Neon alley rim lights
      const cyanLight = new THREE.PointLight("#38bdf8", 0.9, 12);
      cyanLight.position.set(-1.3, 1.2, -9.0);
      this.scene.add(cyanLight);

      const magentaLight = new THREE.PointLight("#e879f9", 0.75, 12);
      magentaLight.position.set(1.3, 1.2, -14.0);
      this.scene.add(magentaLight);

      // Subtle approach glow near the ball
      const approachLight = new THREE.PointLight("#bae6fd", 0.6, 5);
      approachLight.position.set(0, 1.8, 1.2);
      this.scene.add(approachLight);
    }

    _createLaneWoodTexture() {
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 2048;
      const ctx = canvas.getContext("2d");

      // Base warm maple wood
      ctx.fillStyle = "#d9a96c";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // 39 longitudinal wood boards
      const boards = 39;
      const bw = canvas.width / boards;
      for (let i = 0; i < boards; i++) {
        const shade = ((i * 37) % 11) - 5;
        const r = Math.min(255, Math.max(0, 218 + shade * 3));
        const g = Math.min(255, Math.max(0, 168 + shade * 2.5));
        const b = Math.min(255, Math.max(0, 108 + shade * 2));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(i * bw, 0, bw, canvas.height);

        // Subtle plank seam
        ctx.fillStyle = "rgba(88, 48, 18, 0.24)";
        ctx.fillRect(i * bw, 0, 1.5, canvas.height);

        // Wood grain streaks
        ctx.fillStyle = "rgba(120, 68, 25, 0.08)";
        for (let s = 0; s < 6; s++) {
          const gy = ((i * 211 + s * 337) % 1800);
          const gh = 140 + ((i * 53 + s * 91) % 240);
          ctx.fillRect(i * bw + (s * 4) % bw, gy, 2, gh);
        }
      }

      // Oil sheen gradient on front 40ft (top 0..1 of canvas maps z=+3.4..-19.52)
      // Canvas Y=0 corresponds to Z=-19.52 (pins), Y=2048 corresponds to Z=+3.4 (approach)
      const totalLen = LANE.APPROACH_Z - LANE.PIT_START_Z; // 22.92 m
      const zToCanvasY = (z) => ((z - LANE.PIT_START_Z) / totalLen) * canvas.height;

      const foulY = zToCanvasY(LANE.FOUL_LINE_Z);
      const oilEndY = zToCanvasY(LANE.OIL_END_Z);
      const arrowsY = zToCanvasY(LANE.ARROWS_Z);
      const dotsY = zToCanvasY(-2.13); // 7 ft rangefinder dots

      // Subtle cool oil reflection tint between foul line & 40ft
      const oilGrad = ctx.createLinearGradient(0, oilEndY, 0, foulY);
      oilGrad.addColorStop(0, "rgba(186, 230, 253, 0.0)");
      oilGrad.addColorStop(0.35, "rgba(186, 230, 253, 0.12)");
      oilGrad.addColorStop(1, "rgba(186, 230, 253, 0.16)");
      ctx.fillStyle = oilGrad;
      ctx.fillRect(0, oilEndY, canvas.width, foulY - oilEndY);

      // Foul line
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, foulY - 7, canvas.width, 14);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(0, foulY - 2, canvas.width, 4);

      // 7 Rangefinder dots at 7ft
      ctx.fillStyle = "#1e293b";
      const arrowBoards = [5, 10, 15, 20, 25, 30, 35];
      for (const bIdx of arrowBoards) {
        const cx = (bIdx - 0.5) * bw;
        ctx.beginPath();
        ctx.arc(cx, dotsY, 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // 7 Chevron aiming arrows at 15ft (staggered V formation)
      for (let i = 0; i < arrowBoards.length; i++) {
        const bIdx = arrowBoards[i];
        const cx = (bIdx - 0.5) * bw;
        const distFromCenter = Math.abs(i - 3);
        const ay = arrowsY + distFromCenter * 22;
        ctx.fillStyle = i === 3 ? "#b91c1c" : "#1e293b";
        ctx.beginPath();
        ctx.moveTo(cx, ay - 36);
        ctx.lineTo(cx - 14, ay + 10);
        ctx.lineTo(cx, ay - 2);
        ctx.lineTo(cx + 14, ay + 10);
        ctx.closePath();
        ctx.fill();
      }

      // Pin deck spots (subtle dark circles under 10 pins)
      const pinPositions = global.BowlingPhysics3D.PIN_LAYOUT;
      ctx.fillStyle = "rgba(15, 23, 42, 0.35)";
      for (const p of pinPositions) {
        const px = ((p.x + LANE.HALF_WIDTH) / LANE.WIDTH) * canvas.width;
        const py = zToCanvasY(p.z);
        ctx.beginPath();
        ctx.arc(px, py, 12, 0, Math.PI * 2);
        ctx.fill();
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
      return tex;
    }

    _createPinTexture() {
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 512;
      const ctx = canvas.getContext("2d");

      // Warm glossy maple-ivory lacquer
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.55, "#f8fafc");
      grad.addColorStop(1, "#e2e8f0");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Dual classic crimson neck bands (aligned to neck UVs v ~ 0.59..0.70)
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(0, 152, canvas.width, 22);
      ctx.fillRect(0, 186, canvas.width, 14);

      // Subtle thin gold pin-crest accent
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(0, 176, canvas.width, 4);

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      return tex;
    }

    _createBallTexture(profile) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");

      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, profile.color1);
      grad.addColorStop(0.5, profile.color2);
      grad.addColorStop(1, profile.color1);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Marbled pearl swirl ribbons so spinning rotation is crystal-clear
      ctx.strokeStyle = profile.accent;
      ctx.globalAlpha = 0.42;
      for (let i = 0; i < 8; i++) {
        ctx.lineWidth = 10 + (i % 3) * 8;
        ctx.beginPath();
        const y0 = (i / 8) * canvas.height;
        ctx.moveTo(0, y0);
        ctx.bezierCurveTo(170, y0 - 45, 340, y0 + 55, 512, y0);
        ctx.stroke();
      }
      ctx.globalAlpha = 1.0;

      // 3 dark finger grip holes near top pole
      ctx.fillStyle = "#050810";
      const holes = [
        { x: 256, y: 74, r: 12 },
        { x: 236, y: 46, r: 9 },
        { x: 274, y: 46, r: 9 }
      ];
      for (const h of holes) {
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      return tex;
    }

    _createMarqueeTexture() {
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");

      ctx.fillStyle = "#070b18";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Neon border frame
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 8;
      ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "900 72px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 22;
      ctx.fillText("STRIKE ZONE", canvas.width * 0.5, 108);

      ctx.fillStyle = "#f472b6";
      ctx.shadowColor = "#f472b6";
      ctx.shadowBlur = 14;
      ctx.font = "700 32px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("LANE 01  •  PRO SERIES", canvas.width * 0.5, 184);

      const tex = new THREE.CanvasTexture(canvas);
      tex.encoding = THREE.sRGBEncoding;
      return tex;
    }

    _buildAlleyEnvironment() {
      // Main lane deck (extends from approach +3.4 to pit edge -19.52)
      const totalLen = LANE.APPROACH_Z - LANE.PIT_START_Z;
      const centerZ = (LANE.APPROACH_Z + LANE.PIT_START_Z) * 0.5;

      const laneGeo = new THREE.BoxGeometry(LANE.WIDTH, 0.12, totalLen);
      const laneTex = this._createLaneWoodTexture();
      const laneMat = new THREE.MeshPhysicalMaterial({
        map: laneTex,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12
      });
      const laneMesh = new THREE.Mesh(laneGeo, laneMat);
      laneMesh.position.set(0, -0.06, centerZ);
      laneMesh.receiveShadow = true;
      this.scene.add(laneMesh);

      // Wider approach deck behind foul line
      const approachGeo = new THREE.BoxGeometry(2.6, 0.12, LANE.APPROACH_Z + 0.1);
      const approachMat = new THREE.MeshStandardMaterial({
        color: "#8c6239",
        roughness: 0.35,
        metalness: 0.05
      });
      const approachMesh = new THREE.Mesh(approachGeo, approachMat);
      approachMesh.position.set(0, -0.062, (LANE.APPROACH_Z - 0.1) * 0.5);
      approachMesh.receiveShadow = true;
      this.scene.add(approachMesh);

      // Recessed Left & Right Gutters
      const gutterLen = Math.abs(LANE.PIT_START_Z);
      const gutterGeo = new THREE.CylinderGeometry(0.115, 0.115, gutterLen, 16, 1, true, 0, Math.PI);
      gutterGeo.rotateZ(Math.PI / 2);
      gutterGeo.rotateY(Math.PI / 2);
      const gutterMat = new THREE.MeshStandardMaterial({
        color: "#111827",
        roughness: 0.5,
        metalness: 0.25,
        side: THREE.DoubleSide
      });

      for (const side of [-1, 1]) {
        const gMesh = new THREE.Mesh(gutterGeo, gutterMat);
        gMesh.position.set(side * LANE.GUTTER_CENTER, 0.0, -gutterLen * 0.5);
        gMesh.receiveShadow = true;
        this.scene.add(gMesh);

        // Glowing neon lane divider rail
        const railGeo = new THREE.BoxGeometry(0.08, 0.08, gutterLen);
        const railMat = new THREE.MeshStandardMaterial({
          color: "#0f172a",
          roughness: 0.3,
          metalness: 0.4
        });
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(side * (LANE.GUTTER_OUTER + 0.045), 0.02, -gutterLen * 0.5);
        this.scene.add(rail);

        // Thin neon strip along top of divider rail
        const stripGeo = new THREE.BoxGeometry(0.018, 0.014, gutterLen);
        const stripMat = new THREE.MeshBasicMaterial({
          color: side < 0 ? "#38bdf8" : "#e879f9"
        });
        const strip = new THREE.Mesh(stripGeo, stripMat);
        strip.position.set(side * (LANE.GUTTER_OUTER + 0.045), 0.065, -gutterLen * 0.5);
        this.scene.add(strip);
      }

      // Decorative neighboring dark lanes for realistic alley depth
      const adjMat = new THREE.MeshStandardMaterial({
        color: "#1e293b",
        roughness: 0.4,
        metalness: 0.15
      });
      for (const side of [-1, 1]) {
        const adj = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, totalLen), adjMat);
        adj.position.set(side * 1.55, -0.065, centerZ);
        adj.receiveShadow = true;
        this.scene.add(adj);
      }

      // Kickback walls + dark pin pit + back cushion
      const kickMat = new THREE.MeshStandardMaterial({
        color: "#1e293b",
        roughness: 0.35,
        metalness: 0.3
      });
      for (const side of [-1, 1]) {
        const kb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 2.5), kickMat);
        kb.position.set(side * (LANE.KICKBACK_X + 0.05), 0.42, -18.95);
        kb.castShadow = true;
        kb.receiveShadow = true;
        this.scene.add(kb);
      }

      // Pit floor + back curtain
      const pitFloor = new THREE.Mesh(
        new THREE.BoxGeometry(1.8, 0.1, 1.4),
        new THREE.MeshStandardMaterial({ color: "#090d16", roughness: 0.9 })
      );
      pitFloor.position.set(0, -0.4, -19.95);
      this.scene.add(pitFloor);

      const backCurtain = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 1.15, 0.12),
        new THREE.MeshStandardMaterial({ color: "#0f172a", roughness: 0.85 })
      );
      backCurtain.position.set(0, 0.25, LANE.PIT_BACK_Z);
      this.scene.add(backCurtain);

      // Pinsetter Overhead Masking Hood + Neon Marquee
      const hoodMat = new THREE.MeshStandardMaterial({
        color: "#0b1120",
        roughness: 0.3,
        metalness: 0.5
      });
      const hood = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 1.65), hoodMat);
      hood.position.set(0, 1.08, -18.72);
      this.scene.add(hood);

      const marqueeMat = new THREE.MeshBasicMaterial({ map: this._createMarqueeTexture() });
      const marquee = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 0.42), marqueeMat);
      marquee.position.set(0, 1.06, -17.88);
      this.scene.add(marquee);

      // Animated Pinsetter Sweep Bar
      const sweepGroup = new THREE.Group();
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(1.12, 0.14, 0.07),
        new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.3, metalness: 0.7 })
      );
      const barAccent = new THREE.Mesh(
        new THREE.BoxGeometry(1.06, 0.03, 0.075),
        new THREE.MeshBasicMaterial({ color: "#38bdf8" })
      );
      barAccent.position.y = -0.04;
      sweepGroup.add(bar);
      sweepGroup.add(barAccent);
      sweepGroup.position.set(0, 0.75, -17.7);
      this.scene.add(sweepGroup);
      this.sweepMesh = sweepGroup;
    }

    _buildPinGeometry() {
      // Authentic 15-inch USBC bowling pin silhouette shifted by -LANE.PIN_COM_Y
      const pts = [
        [0.000, 0.000],
        [0.028, 0.000],
        [0.044, 0.038],
        [0.059, 0.095],
        [0.0605, 0.125], // belly max radius (2.38 in)
        [0.052, 0.175],
        [0.033, 0.228],
        [0.023, 0.265],  // neck
        [0.025, 0.295],
        [0.032, 0.332],
        [0.030, 0.362],
        [0.018, 0.376],
        [0.000, 0.381]
      ].map(([r, y]) => new THREE.Vector2(r, y - LANE.PIN_COM_Y));

      return new THREE.LatheGeometry(pts, 24);
    }

    _buildBallAssets() {
      this.pinGeo = this._buildPinGeometry();
      this.pinMat = new THREE.MeshPhysicalMaterial({
        map: this._createPinTexture(),
        roughness: 0.16,
        metalness: 0.02,
        clearcoat: 0.9,
        clearcoatRoughness: 0.1
      });

      this.ballGeo = new THREE.SphereGeometry(LANE.BALL_RADIUS, 32, 24);
      for (const [key, profile] of Object.entries(BALL_PROFILES)) {
        this.ballMaterials[key] = new THREE.MeshPhysicalMaterial({
          map: this._createBallTexture(profile),
          roughness: 0.12,
          metalness: 0.08,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08
        });
      }

      this.ballMesh = new THREE.Mesh(this.ballGeo, this.ballMaterials.cobalt);
      this.ballMesh.castShadow = true;
      this.ballMesh.receiveShadow = true;
      this.scene.add(this.ballMesh);
    }

    _buildAimVisuals() {
      this.scene.add(this.aimGroup);

      // Curved path prediction dots
      this.aimDots = [];
      const dotGeo = new THREE.SphereGeometry(0.016, 10, 8);
      for (let i = 0; i < 30; i++) {
        const t = i / 29;
        const mat = new THREE.MeshBasicMaterial({
          color: "#38bdf8",
          transparent: true,
          opacity: 0.85 * (1 - t * 0.72)
        });
        const dot = new THREE.Mesh(dotGeo, mat);
        this.aimDots.push(dot);
        this.aimGroup.add(dot);
      }

      // Target arrow ring at headpin/target line
      const ringGeo = new THREE.RingGeometry(0.065, 0.09, 24);
      ringGeo.rotateX(-Math.PI / 2);
      this.targetRing = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: "#fbbf24", transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      );
      this.aimGroup.add(this.targetRing);

      // Power halo around ball when hovering, charging, or dragging
      const haloGeo = new THREE.RingGeometry(LANE.BALL_RADIUS * 1.18, LANE.BALL_RADIUS * 1.55, 32);
      haloGeo.rotateX(-Math.PI / 2);
      this.powerRing = new THREE.Mesh(
        haloGeo,
        new THREE.MeshBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.0, side: THREE.DoubleSide })
      );
      this.aimGroup.add(this.powerRing);

      // Visible 3D aim-direction arrow indicator on the lane in front of the ball
      this.aimArrow = new THREE.Group();
      const shaftGeo = new THREE.PlaneGeometry(0.032, 0.52);
      shaftGeo.rotateX(-Math.PI / 2);
      shaftGeo.translate(0, 0, -0.34);
      const shaftMat = new THREE.MeshBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide
      });
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);

      const headShape = new THREE.Shape();
      headShape.moveTo(0, 0.14);
      headShape.lineTo(-0.075, 0);
      headShape.lineTo(0.075, 0);
      headShape.closePath();
      const headGeo = new THREE.ShapeGeometry(headShape);
      headGeo.rotateX(-Math.PI / 2);
      headGeo.translate(0, 0, -0.58);
      const headMat = new THREE.MeshBasicMaterial({
        color: "#fbbf24",
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide
      });
      const head = new THREE.Mesh(headGeo, headMat);
      this.aimArrow.add(shaft);
      this.aimArrow.add(head);
      this.aimArrowShaftMat = shaftMat;
      this.aimArrowHeadMat = headMat;
      this.aimGroup.add(this.aimArrow);

      // Pullback tension tether shown while dragging backwards
      const tetherGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.01, 0),
        new THREE.Vector3(0, 0.01, 0)
      ]);
      this.pullTether = new THREE.Line(
        tetherGeo,
        new THREE.LineBasicMaterial({ color: "#fbbf24", transparent: true, opacity: 0.75 })
      );
      this.pullTether.visible = false;
      this.aimGroup.add(this.pullTether);
    }

    syncPins(physicsPins) {
      const activeIds = new Set();

      for (const p of physicsPins) {
        if (p.removed) continue;
        activeIds.add(p.id);
        let mesh = this.pinMeshes.get(p.id);
        if (!mesh) {
          mesh = new THREE.Mesh(this.pinGeo, this.pinMat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          this.scene.add(mesh);
          this.pinMeshes.set(p.id, mesh);
        }
        mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
        mesh.quaternion.set(
          p.body.quaternion.x,
          p.body.quaternion.y,
          p.body.quaternion.z,
          p.body.quaternion.w
        );
      }

      // Remove meshes of swept pins
      for (const [id, mesh] of this.pinMeshes.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(mesh);
          this.pinMeshes.delete(id);
        }
      }
    }

    spawnPinBurst(pos, intensity = 0.7) {
      const count = Math.round(4 + intensity * 6);
      const geo = new THREE.SphereGeometry(0.015, 6, 6);
      for (let i = 0; i < count; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? "#fbbf24" : "#38bdf8",
          transparent: true,
          opacity: 0.9
        });
        const m = new THREE.Mesh(geo, mat);
        m.position.set(pos.x, pos.y + 0.06, pos.z);
        this.scene.add(m);
        this.particles.push({
          mesh: m,
          vx: (Math.random() - 0.5) * 2.8,
          vy: 1.2 + Math.random() * 2.5,
          vz: (Math.random() - 0.5) * 2.8,
          life: 0.45 + Math.random() * 0.25,
          maxLife: 0.7
        });
      }
    }

    _updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        if (pt.life <= 0) {
          this.scene.remove(pt.mesh);
          pt.mesh.material.dispose();
          this.particles.splice(i, 1);
          continue;
        }
        pt.vy -= 9.8 * dt;
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.y += pt.vy * dt;
        pt.mesh.position.z += pt.vz * dt;
        pt.mesh.material.opacity = Math.max(0, pt.life / pt.maxLife);
      }
    }

    // Raycast strictly against the 3D bowling ball mesh (never pins or lane)
    isPointerOnBall(clientX, clientY) {
      if (!this.ballMesh || !this.ballMesh.visible) return false;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

      this._raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
      const hits = this._raycaster.intersectObject(this.ballMesh, false);
      return hits.length > 0;
    }

    // Converts screen client coordinates into approach X/Z position on y = BALL_RADIUS plane
    screenToLaneApproach(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ndcY = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

      this._raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LANE.BALL_RADIUS);
      const hit = new THREE.Vector3();
      if (this._raycaster.ray.intersectPlane(plane, hit)) {
        return hit;
      }
      return null;
    }

    updateSweepAnimation(progress) {
      // progress: 0 (idle up) -> 0.5 (dropped & sweeping back) -> 1 (returning up)
      if (!this.sweepMesh) return;
      if (progress <= 0 || progress >= 1) {
        this.sweepMesh.position.set(0, 0.75, -17.7);
        return;
      }
      if (progress < 0.25) {
        const t = progress / 0.25;
        this.sweepMesh.position.set(0, 0.75 - t * 0.66, -17.7);
      } else if (progress < 0.7) {
        const t = (progress - 0.25) / 0.45;
        this.sweepMesh.position.set(0, 0.09, -17.7 - t * 1.85);
      } else {
        const t = (progress - 0.7) / 0.3;
        this.sweepMesh.position.set(0, 0.09 + t * 0.66, -19.55 + t * 1.85);
      }
    }

    updateCamera(phase, physicsWorld, dt) {
      const targetPos = new THREE.Vector3();
      const targetLook = new THREE.Vector3();

      if (phase === "AIMING" || phase === "SWEEPING") {
        if (this.cameraMode === "broadcast") {
          targetPos.set(0, 1.6, 3.35);
          targetLook.set(0, 0.18, -10.5);
        } else if (this.cameraMode === "low") {
          targetPos.set(0, 0.78, 2.85);
          targetLook.set(0, 0.16, -11.0);
        } else {
          // Follow mode default: crisp over-the-ball POV with generous pullback visibility
          targetPos.set(0, 1.1, 3.25);
          targetLook.set(0, 0.16, -10.0);
        }
      } else if (phase === "ROLLING" || phase === "PIN_SETTLING") {
        const ball = physicsWorld.ball;
        const meta = physicsWorld.ballMeta;

        if (this.cameraMode === "broadcast") {
          const z = ball ? ball.position.z : -18;
          const t = Math.min(1, Math.max(0, -z / 18));
          targetPos.set(0.35 * t, 1.55 - 0.25 * t, 2.8 - t * 10.5);
          targetLook.set(0, 0.18, -17.5);
        } else if (ball && (!meta || !meta.inPit) && ball.position.z > -15.6) {
          // Dynamic chase camera trailing ball smoothly
          const offsetZ = this.cameraMode === "low" ? 1.55 : 2.15;
          const heightY = this.cameraMode === "low" ? 0.52 : 0.86;
          targetPos.set(
            ball.position.x * 0.45,
            heightY,
            Math.min(2.55, ball.position.z + offsetZ)
          );
          targetLook.set(ball.position.x * 0.55, 0.16, Math.min(-6, ball.position.z - 8.5));
        } else {
          // Pin-deck impact dramatic angle
          targetPos.set(0.75, 0.92, -13.6);
          targetLook.set(0, 0.18, -18.65);
        }
      } else {
        targetPos.set(0.85, 1.25, -13.2);
        targetLook.set(0, 0.22, -18.5);
      }

      const smooth = 1 - Math.exp(-6.5 * Math.min(dt, 0.05));
      this.camPos.lerp(targetPos, smooth);
      this.camLook.lerp(targetLook, smooth);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
    }

    render(sceneState, physicsWorld, dt) {
      this._updateParticles(dt);
      this.syncPins(physicsWorld.pins);
      this.updateSweepAnimation(sceneState.sweepProgress || 0);
      this.updateCamera(sceneState.phase, physicsWorld, dt);

      // Update ball mesh material & reset emissive state
      const targetMat = this.ballMaterials[sceneState.ballKey] || this.ballMaterials.cobalt;
      if (this.ballMesh.material !== targetMat) {
        this.ballMesh.material = targetMat;
      }

      if (sceneState.phase === "AIMING") {
        const { posX, angleDeg, spin, powerPct } = sceneState.aim;
        const ballZ = sceneState.aim.ballZ !== undefined ? sceneState.aim.ballZ : LANE.BALL_START_Z;
        const selected = Boolean(sceneState.ballSelected);
        const hovered = Boolean(sceneState.ballHovered);

        this.ballMesh.visible = true;
        const targetLift = selected ? 0.012 : hovered ? 0.005 : 0;
        this.ballMesh.position.x += (posX - this.ballMesh.position.x) * Math.min(1, dt * 18);
        this.ballMesh.position.y += (LANE.BALL_RADIUS + targetLift - this.ballMesh.position.y) * Math.min(1, dt * 16);
        this.ballMesh.position.z += (ballZ - this.ballMesh.position.z) * Math.min(1, dt * 18);

        const targetScale = selected ? 1.07 : hovered ? 1.03 : 1.0;
        this._ballScale += (targetScale - this._ballScale) * Math.min(1, dt * 14);
        this.ballMesh.scale.setScalar(this._ballScale);

        if (selected) {
          targetMat.emissive.set("#0ea5e9");
          targetMat.emissiveIntensity = 0.28;
        } else if (hovered) {
          targetMat.emissive.set("#38bdf8");
          targetMat.emissiveIntensity = 0.14;
        } else {
          targetMat.emissive.set("#000000");
          targetMat.emissiveIntensity = 0;
        }

        // Subtle orientation showing aim angle & spin direction
        this.ballMesh.rotation.set(0, -(angleDeg * Math.PI) / 180, -spin * 0.04);

        this.aimGroup.visible = true;
        const previewPower = Math.max(35, powerPct);
        const path = predictBallPath(posX, angleDeg, spin, previewPower, sceneState.ballKey, 64, ballZ);
        const stepStride = Math.max(1, Math.floor(path.length / this.aimDots.length));
        let lastPt = path[0];

        for (let i = 0; i < this.aimDots.length; i++) {
          const idx = Math.min(path.length - 1, (i + 1) * stepStride);
          const pt = path[idx];
          const dot = this.aimDots[i];
          dot.visible = idx < path.length;
          dot.position.set(pt.x, pt.y * 0.16, pt.z);
          dot.material.color.set(pt.inGutter ? "#fb7185" : selected ? "#fde047" : "#38bdf8");
          lastPt = pt;
        }

        if (lastPt) {
          this.targetRing.position.set(lastPt.x, 0.008, lastPt.z);
          this.targetRing.material.color.set(lastPt.inGutter ? "#fb7185" : "#fbbf24");
        }

        // Direction arrow originating directly from the ball
        if (this.aimArrow) {
          this.aimArrow.position.set(posX, 0.009, ballZ);
          this.aimArrow.rotation.y = -(angleDeg * Math.PI) / 180;
          const arrowLen = selected ? 0.75 + (powerPct / 100) * 0.65 : 0.85;
          this.aimArrow.scale.set(1, 1, arrowLen);
          this.aimArrowShaftMat.color.set(selected && sceneState.sufficientDrag ? "#fbbf24" : "#38bdf8");
          this.aimArrowHeadMat.color.set(selected && sceneState.sufficientDrag ? "#f97316" : "#fbbf24");
        }

        // Pullback tether from rest line to pulled-back ball
        if (this.pullTether) {
          const pullbackDist = Math.max(0, ballZ - LANE.BALL_START_Z);
          if (selected && pullbackDist > 0.02) {
            this.pullTether.visible = true;
            const posAttr = this.pullTether.geometry.attributes.position;
            posAttr.setXYZ(0, sceneState.anchorX !== undefined ? sceneState.anchorX : posX, 0.012, LANE.BALL_START_Z);
            posAttr.setXYZ(1, posX, 0.012, ballZ);
            posAttr.needsUpdate = true;
          } else {
            this.pullTether.visible = false;
          }
        }

        // Power halo around ball when hovered, charging, or dragging
        const activePower = sceneState.charging || selected || hovered;
        if (activePower) {
          const scale = selected ? 0.85 + (powerPct / 100) * 0.75 : hovered ? 0.96 : 0.85 + (powerPct / 100) * 0.65;
          this.powerRing.position.set(posX, 0.008, ballZ);
          this.powerRing.scale.set(scale, scale, 1);
          this.powerRing.material.opacity = selected ? (sceneState.sufficientDrag ? 0.85 : 0.45) : hovered ? 0.45 : 0.72;
          this.powerRing.material.color.set(
            selected && !sceneState.sufficientDrag
              ? "#94a3b8"
              : powerPct > 88
              ? "#f97316"
              : "#38bdf8"
          );
        } else {
          this.powerRing.material.opacity = 0;
        }
      } else {
        this.aimGroup.visible = false;
        this._ballScale = 1.0;
        this.ballMesh.scale.setScalar(1.0);
        targetMat.emissive.set("#000000");
        targetMat.emissiveIntensity = 0;

        const ball = physicsWorld.ball;
        if (ball) {
          this.ballMesh.visible = true;
          this.ballMesh.position.set(ball.position.x, ball.position.y, ball.position.z);
          this.ballMesh.quaternion.set(
            ball.quaternion.x,
            ball.quaternion.y,
            ball.quaternion.z,
            ball.quaternion.w
          );
        } else {
          this.ballMesh.visible = false;
        }
      }

      this.renderer.render(this.scene, this.camera);
    }
  }

  global.BowlingRenderer3D = BowlingRenderer3D;
})(typeof window !== "undefined" ? window : globalThis);
