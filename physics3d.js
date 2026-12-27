(function (global) {
  "use strict";

  // Standard 10-pin bowling dimensions in meters (1 inch = 0.0254 m)
  // Coordinate system: X = left(-) / right(+), Y = up(+), Z = down-lane(-)
  const INCH = 0.0254;
  const LANE = {
    WIDTH: 41.5 * INCH,          // 1.0541 m
    HALF_WIDTH: 20.75 * INCH,    // 0.52705 m
    GUTTER_INNER: 20.75 * INCH,
    GUTTER_CENTER: 25.4 * INCH,  // 0.645 m
    GUTTER_OUTER: 30.2 * INCH,   // 0.767 m
    GUTTER_DEPTH: 0.088,         // ~3.5 in drop
    APPROACH_Z: 3.4,             // approach starts behind foul line
    FOUL_LINE_Z: 0,
    BALL_START_Z: 0.45,          // ~18 in behind foul line (leaves room for pullback)
    ARROWS_Z: -15 * 12 * INCH,   // -4.572 m (15 ft)
    OIL_END_Z: -40 * 12 * INCH,  // -12.192 m (40 ft)
    HEADPIN_Z: -60 * 12 * INCH,  // -18.288 m (60 ft)
    PIN_ROW_DZ: 10.3923 * INCH,  // 0.26396 m
    PIN_DX: 12.0 * INCH,         // 0.3048 m
    PIT_START_Z: -19.52,         // 64.04 ft (pin deck edge)
    PIT_BACK_Z: -20.32,
    KICKBACK_X: 0.562,           // side kickback wall inner face
    BALL_RADIUS: 4.25 * INCH,    // 0.10795 m
    PIN_RADIUS: 2.38 * INCH,     // 0.06045 m (belly)
    PIN_BASE_RADIUS: 1.125 * INCH,
    PIN_HEIGHT: 15.0 * INCH,     // 0.381 m
    PIN_COM_Y: 0.122             // center of mass height above lane (matches ball impact height)
  };

  const BALL_PROFILES = {
    cobalt: {
      name: "Cobalt Pearl",
      desc: "Balanced skid-flip",
      color1: "#3b82f6",
      color2: "#1e3a8a",
      accent: "#93c5fd",
      mass: 7.6,
      hookPower: 1.0,
      restitution: 0.45
    },
    crimson: {
      name: "Crimson Reactive",
      desc: "Aggressive backend hook",
      color1: "#f43f5e",
      color2: "#881337",
      accent: "#fda4af",
      mass: 7.6,
      hookPower: 1.34,
      restitution: 0.46
    },
    emerald: {
      name: "Emerald Urethane",
      desc: "Smooth predictable arc",
      color1: "#10b981",
      color2: "#064e3b",
      accent: "#6ee7b7",
      mass: 7.4,
      hookPower: 0.72,
      restitution: 0.44
    },
    obsidian: {
      name: "Obsidian Gold",
      desc: "Heavy 16lb pin-crusher",
      color1: "#334155",
      color2: "#090d16",
      accent: "#fbbf24",
      mass: 8.4,
      hookPower: 1.06,
      restitution: 0.48
    }
  };

  const PIN_LAYOUT = [
    { id: 1, x: 0, z: LANE.HEADPIN_Z },
    { id: 2, x: -LANE.PIN_DX * 0.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ },
    { id: 3, x: LANE.PIN_DX * 0.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ },
    { id: 4, x: -LANE.PIN_DX, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 2 },
    { id: 5, x: 0, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 2 },
    { id: 6, x: LANE.PIN_DX, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 2 },
    { id: 7, x: -LANE.PIN_DX * 1.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 3 },
    { id: 8, x: -LANE.PIN_DX * 0.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 3 },
    { id: 9, x: LANE.PIN_DX * 0.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 3 },
    { id: 10, x: LANE.PIN_DX * 1.5, z: LANE.HEADPIN_Z - LANE.PIN_ROW_DZ * 3 }
  ];

  // Computes lane lateral grip (0..1) based on Z position (oil on front 40ft, dry on backend 20ft)
  function getLaneGrip(z) {
    if (z > LANE.FOUL_LINE_Z) return 0.25;
    if (z > LANE.OIL_END_Z) {
      // Front 40 ft oiled zone: slight gradual transition near 35-40ft
      const t = Math.max(0, (LANE.FOUL_LINE_Z - z) / (LANE.FOUL_LINE_Z - LANE.OIL_END_Z));
      return 0.08 + 0.14 * (t * t);
    }
    // Dry backend (40ft to 60ft): rapid grip buildup
    const dryDist = Math.max(0, LANE.OIL_END_Z - z);
    const ramp = Math.min(1, dryDist / 1.4);
    return 0.22 + 0.78 * ramp;
  }

  function powerToSpeed(powerPct) {
    // 35% -> ~5.7 m/s (12.8 mph), 100% -> ~10.4 m/s (23.3 mph)
    const p = Math.max(35, Math.min(100, powerPct));
    return 3.2 + (p / 100) * 7.2;
  }

  function speedToMph(speedMps) {
    return speedMps * 2.23694;
  }

  // Deterministic preview trajectory matching the oil/hook physics
  function predictBallPath(startX, aimDeg, spin, powerPct, profileKey, steps = 44, startZ = LANE.BALL_START_Z) {
    const profile = BALL_PROFILES[profileKey] || BALL_PROFILES.cobalt;
    const speed = powerToSpeed(powerPct);
    const rad = (aimDeg * Math.PI) / 180;

    let x = startX;
    let z = startZ;
    let vx = Math.sin(rad) * speed;
    let vz = -Math.cos(rad) * speed;
    let remainingSpin = Math.abs(spin);
    const spinDir = Math.sign(spin);

    const points = [{ x, y: LANE.BALL_RADIUS, z, inGutter: false }];
    const dt = 0.045;

    for (let i = 0; i < steps; i++) {
      if (z <= LANE.HEADPIN_Z - 0.15) break;

      const inGutter = Math.abs(x) > LANE.HALF_WIDTH && z < 0;
      if (inGutter) {
        x = Math.sign(x) * LANE.GUTTER_CENTER;
        vx = 0;
        vz *= 0.992;
      } else {
        const grip = getLaneGrip(z);
        if (remainingSpin > 0.01 && spinDir !== 0) {
          // Lateral hook acceleration scaled by spin & coverstock
          const hookAccel = spinDir * (0.28 * Math.abs(spin)) * grip * profile.hookPower;
          vx += hookAccel * dt;
          remainingSpin = Math.max(0, remainingSpin - grip * 0.55 * dt);
        }
        vz *= 1 - (0.018 + 0.02 * grip) * dt;
      }

      x += vx * dt;
      z += vz * dt;
      const y = inGutter ? LANE.BALL_RADIUS - LANE.GUTTER_DEPTH * 0.85 : LANE.BALL_RADIUS;
      points.push({ x, y, z, inGutter });
    }

    return points;
  }

  class BowlingPhysicsWorld {
    constructor(callbacks = {}) {
      this.onPinHit = callbacks.onPinHit || null;
      this.onGutterDrop = callbacks.onGutterDrop || null;
      this.world = new CANNON.World();
      this.world.gravity.set(0, -9.81, 0);
      this.world.broadphase = new CANNON.SAPBroadphase(this.world);
      this.world.solver.iterations = 24;
      this.world.solver.tolerance = 0.0005;
      this.world.allowSleep = true;

      this.materials = {
        lane: new CANNON.Material("lane"),
        gutter: new CANNON.Material("gutter"),
        ball: new CANNON.Material("ball"),
        pin: new CANNON.Material("pin"),
        wall: new CANNON.Material("wall")
      };

      this._setupContacts();
      this._buildStaticArena();

      this.pins = [];
      this.ball = null;
      this.ballMeta = null;
      this._lastPinSoundTime = 0;
    }

    _setupContacts() {
      const m = this.materials;
      const addContact = (a, b, friction, restitution, stiffness = 1e7, relax = 3) => {
        this.world.addContactMaterial(
          new CANNON.ContactMaterial(a, b, {
            friction,
            restitution,
            contactEquationStiffness: stiffness,
            contactEquationRelaxation: relax
          })
        );
      };

      addContact(m.ball, m.lane, 0.03, 0.10, 5e6, 3);
      addContact(m.ball, m.gutter, 0.06, 0.08, 4e6, 3);
      addContact(m.ball, m.pin, 0.30, 0.88, 1.2e7, 2.2);
      addContact(m.ball, m.wall, 0.20, 0.25, 6e6, 3);
      addContact(m.pin, m.lane, 0.08, 0.22, 6e6, 3);
      addContact(m.pin, m.pin, 0.12, 0.86, 1e7, 2.2);
      addContact(m.pin, m.wall, 0.10, 0.80, 9e6, 2.5);
      addContact(m.pin, m.gutter, 0.18, 0.22, 5e6, 3);
    }

    _addStaticBox(hx, hy, hz, x, y, z, material, rx = 0, ry = 0, rz = 0) {
      const body = new CANNON.Body({
        mass: 0,
        material
      });
      body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
      body.position.set(x, y, z);
      if (rx || ry || rz) {
        body.quaternion.setFromEuler(rx, ry, rz);
      }
      this.world.addBody(body);
      return body;
    }

    _buildStaticArena() {
      const m = this.materials;

      // Approach floor (wider so ball never falls off behind foul line)
      this._addStaticBox(1.1, 0.25, 2.0, 0, -0.25, 2.0, m.lane);

      // Main bowling lane slab from foul line (z=0) to pin deck edge (z=-19.52)
      const laneLen = Math.abs(LANE.PIT_START_Z);
      this._addStaticBox(LANE.HALF_WIDTH, 0.25, laneLen * 0.5, 0, -0.25, -laneLen * 0.5, m.lane);

      // Left & Right recessed gutter troughs (floor + outer curb)
      const gutterZ = -laneLen * 0.5;
      const gutterFloorY = -LANE.GUTTER_DEPTH - 0.15;
      const gutterHalfW = (LANE.GUTTER_OUTER - LANE.HALF_WIDTH) * 0.5 + 0.03;
      const gutterX = LANE.HALF_WIDTH + (LANE.GUTTER_OUTER - LANE.HALF_WIDTH) * 0.5;

      // Left gutter floor + outer wall
      this._addStaticBox(gutterHalfW, 0.15, laneLen * 0.5, -gutterX, gutterFloorY, gutterZ, m.gutter);
      this._addStaticBox(0.05, 0.24, laneLen * 0.5, -(LANE.GUTTER_OUTER + 0.05), 0.04, gutterZ, m.wall);

      // Right gutter floor + outer wall
      this._addStaticBox(gutterHalfW, 0.15, laneLen * 0.5, gutterX, gutterFloorY, gutterZ, m.gutter);
      this._addStaticBox(0.05, 0.24, laneLen * 0.5, LANE.GUTTER_OUTER + 0.05, 0.04, gutterZ, m.wall);

      // Pit floor & back cushion wall
      this._addStaticBox(1.0, 0.2, 0.65, 0, -0.58, -19.95, m.wall);
      this._addStaticBox(1.0, 0.65, 0.12, 0, 0.05, LANE.PIT_BACK_Z - 0.12, m.wall);

      // Kickback side walls around the pin deck so pins ricochet authentically
      const kickLen = 2.6;
      const kickZ = -18.95;
      this._addStaticBox(0.06, 0.45, kickLen * 0.5, -LANE.KICKBACK_X - 0.06, 0.35, kickZ, m.wall);
      this._addStaticBox(0.06, 0.45, kickLen * 0.5, LANE.KICKBACK_X + 0.06, 0.35, kickZ, m.wall);
    }

    _createPinBody(id, x, z) {
      const body = new CANNON.Body({
        mass: 1.28,
        material: this.materials.pin,
        linearDamping: 0.012,
        angularDamping: 0.015,
        allowSleep: true,
        sleepSpeedLimit: 0.08,
        sleepTimeLimit: 0.35
      });

      // Cannon 0.6.2 cylinders align along local Z, so rotate -PI/2 around X to stand along +Y
      const rotX = new CANNON.Quaternion();
      rotX.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);

      // Lower heavy belly + flat base: height 0.18m, spans local y [-0.122 .. +0.058] (world y 0.00..0.18)
      const lowerCyl = new CANNON.Cylinder(LANE.PIN_RADIUS, LANE.PIN_BASE_RADIUS, 0.18, 12);
      body.addShape(lowerCyl, new CANNON.Vec3(0, -0.032, 0), rotX);

      // Upper tapered shoulder/neck: height 0.15m, spans local y [+0.058 .. +0.208]
      const upperCyl = new CANNON.Cylinder(0.025, LANE.PIN_RADIUS, 0.15, 12);
      body.addShape(upperCyl, new CANNON.Vec3(0, 0.133, 0), rotX);

      // Rounded head sphere: spans up to +0.259m (world y ~ 0.381m = 15in)
      const headSphere = new CANNON.Sphere(0.031);
      body.addShape(headSphere, new CANNON.Vec3(0, 0.228, 0));

      body.position.set(x, LANE.PIN_COM_Y, z);
      body.sleep(); // Start motionless until impacted

      body.addEventListener("collide", (e) => {
        if (!this.onPinHit) return;
        const impactVel = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (impactVel > 0.75) {
          const now = performance.now();
          if (now - this._lastPinSoundTime > 24) {
            this._lastPinSoundTime = now;
            const intensity = Math.min(1, (impactVel - 0.75) / 6.5);
            this.onPinHit(intensity, body.position);
          }
        }
      });

      this.world.addBody(body);

      return {
        id,
        body,
        standing: true,
        removed: false,
        homeX: x,
        homeZ: z
      };
    }

    resetPins(keepStandingOnly = false) {
      if (!keepStandingOnly) {
        // Full 10-pin rack
        for (const p of this.pins) {
          this.world.removeBody(p.body);
        }
        this.pins = PIN_LAYOUT.map((spec) => this._createPinBody(spec.id, spec.x, spec.z));
        return;
      }

      // Sweep fallen pins and re-seat remaining standing pins cleanly upright
      const kept = [];
      for (const p of this.pins) {
        if (this._isPinUpright(p)) {
          p.body.position.set(p.homeX, LANE.PIN_COM_Y, p.homeZ);
          p.body.velocity.set(0, 0, 0);
          p.body.angularVelocity.set(0, 0, 0);
          p.body.quaternion.set(0, 0, 0, 1);
          p.body.sleep();
          p.standing = true;
          p.removed = false;
          kept.push(p);
        } else {
          p.removed = true;
          this.world.removeBody(p.body);
        }
      }
      this.pins = kept;
    }

    clearBall() {
      if (this.ball) {
        this.world.removeBody(this.ball);
        this.ball = null;
      }
      this.ballMeta = null;
    }

    launchBall(startX, aimDeg, spin, powerPct, profileKey, startZ = LANE.BALL_START_Z) {
      this.clearBall();
      const profile = BALL_PROFILES[profileKey] || BALL_PROFILES.cobalt;
      const speed = powerToSpeed(powerPct);
      const rad = (aimDeg * Math.PI) / 180;

      const body = new CANNON.Body({
        mass: profile.mass,
        material: this.materials.ball,
        linearDamping: 0.015,
        angularDamping: 0.02,
        allowSleep: false
      });
      body.addShape(new CANNON.Sphere(LANE.BALL_RADIUS));
      body.position.set(startX, LANE.BALL_RADIUS + 0.002, startZ);

      const vx = Math.sin(rad) * speed;
      const vz = -Math.cos(rad) * speed;
      body.velocity.set(vx, -0.05, vz);

      // Authentic forward roll + side rev angular velocity
      const forwardOmega = vz / LANE.BALL_RADIUS;
      const sideOmega = -spin * 2.4;
      body.angularVelocity.set(forwardOmega, sideOmega * 0.25, sideOmega);

      this.world.addBody(body);
      this.ball = body;
      this.ballMeta = {
        profile,
        spin,
        remainingSpin: Math.abs(spin),
        spinDir: Math.sign(spin),
        initialMph: speedToMph(speed).toFixed(1),
        inGutter: false,
        inPit: false,
        hitAnyPin: false,
        gutterTriggered: false,
        trail: []
      };

      // Wake up pins gently only on contact; keep them asleep until hit
      return this.ballMeta;
    }

    step(dt) {
      const clampedDt = Math.min(dt, 0.04);

      if (this.ball && this.ballMeta) {
        const b = this.ball;
        const meta = this.ballMeta;
        const pos = b.position;

        // Check gutter state
        if (!meta.inPit && pos.z < LANE.FOUL_LINE_Z && pos.z > LANE.PIT_START_Z) {
          if (Math.abs(pos.x) > LANE.HALF_WIDTH + 0.012) {
            if (!meta.inGutter) {
              meta.inGutter = true;
              if (!meta.gutterTriggered && this.onGutterDrop) {
                meta.gutterTriggered = true;
                this.onGutterDrop();
              }
            }
          }
        }

        // Check pit state
        if (pos.z < LANE.PIT_START_Z || pos.y < -0.22) {
          meta.inPit = true;
        }

        // Apply oil-to-dry backend hook force when on the lane surface
        if (!meta.inGutter && !meta.inPit && pos.y < LANE.BALL_RADIUS + 0.05) {
          const grip = getLaneGrip(pos.z);

          if (meta.remainingSpin > 0.01 && meta.spinDir !== 0) {
            const hookAccel = meta.spinDir * (0.28 * Math.abs(meta.spin)) * grip * meta.profile.hookPower;
            b.force.x += b.mass * hookAccel;
            meta.remainingSpin = Math.max(0, meta.remainingSpin - grip * 0.55 * clampedDt);
          }

          // Subtle lane rolling resistance
          b.velocity.z *= 1 - (0.016 + 0.018 * grip) * clampedDt;

          // Keep visual spin lively and proportional to hook
          const targetSpinZ = -meta.spinDir * (1.5 + meta.remainingSpin * 2.2);
          b.angularVelocity.z += (targetSpinZ - b.angularVelocity.z) * 4 * clampedDt;
        }

        // Record trail points for visual streak
        if (!meta.inPit && pos.z < LANE.BALL_START_Z - 0.2) {
          const last = meta.trail[meta.trail.length - 1];
          if (!last || Math.hypot(pos.x - last.x, pos.z - last.z) > 0.35) {
            meta.trail.push({ x: pos.x, y: pos.y, z: pos.z });
            if (meta.trail.length > 52) meta.trail.shift();
          }
        }

        // Check if ball hit pin zone
        if (!meta.hitAnyPin && pos.z < LANE.HEADPIN_Z + 0.35 && !meta.inGutter) {
          meta.hitAnyPin = true;
        }
      }

      // High-precision 240Hz sub-stepping prevents pin/ball tunneling at high speed
      this.world.step(1 / 240, clampedDt, 12);

      // Update standing flags
      for (const p of this.pins) {
        p.standing = this._isPinUpright(p);
      }
    }

    _isPinUpright(pin) {
      if (pin.removed) return false;
      const pos = pin.body.position;
      if (pos.y < 0.04 || pos.z < LANE.PIT_START_Z + 0.02 || Math.abs(pos.x) > LANE.KICKBACK_X + 0.1) {
        return false;
      }
      // Compute local +Y axis in world space to measure tilt angle
      const up = new CANNON.Vec3(0, 1, 0);
      const worldUp = pin.body.quaternion.vmult(up);
      // cos(theta) < 0.78 (~38.7 deg tilt) counts as knocked down
      return worldUp.y >= 0.78;
    }

    getStandingPinIds() {
      const ids = [];
      for (const p of this.pins) {
        if (this._isPinUpright(p)) {
          ids.push(p.id);
        }
      }
      ids.sort((a, b) => a - b);
      return ids;
    }

    isEverythingSettled() {
      const ballDone =
        !this.ball ||
        (this.ballMeta && this.ballMeta.inPit) ||
        this.ball.position.z < LANE.PIT_START_Z - 0.1 ||
        this.ball.velocity.lengthSquared() < 0.04;

      if (!ballDone) return false;

      for (const p of this.pins) {
        if (p.removed) continue;
        // Ignore pins already deep in pit
        if (p.body.position.y < -0.18 || p.body.position.z < LANE.PIT_START_Z - 0.15) continue;
        const speedSq = p.body.velocity.lengthSquared();
        const angSq = p.body.angularVelocity.lengthSquared();
        if (speedSq > 0.045 || angSq > 0.35) {
          return false;
        }
      }
      return true;
    }
  }

  global.BowlingPhysics3D = {
    LANE,
    BALL_PROFILES,
    PIN_LAYOUT,
    powerToSpeed,
    speedToMph,
    predictBallPath,
    BowlingPhysicsWorld
  };
})(typeof window !== "undefined" ? window : globalThis);
