(function (global) {
  "use strict";

  const { LANE } = global.BowlingPhysics;

  class BowlingRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.cam = {
        x: 0,
        y: -135,
        z: 42,
        focal: 980,
        horizonRatio: 0.23
      };
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(320, Math.round(rect.width * dpr));
      const targetH = Math.max(260, Math.round(rect.height * dpr));
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
    }

    updateCamera(ball, state) {
      let targetY = -135;
      let targetZ = 42;
      let targetX = 0;

      if (state === "ROLLING" || state === "PIN_SETTLING") {
        if (ball && !ball.inPit) {
          targetY = Math.min(415, Math.max(-135, ball.y - 175));
          const progress = Math.max(0, Math.min(1, (ball.y - 80) / 550));
          targetZ = 42 - progress * 9;
          targetX = ball.x * 0.22;
        } else {
          targetY = 415;
          targetZ = 33;
        }
      }

      const lerp = 0.085;
      this.cam.x += (targetX - this.cam.x) * lerp;
      this.cam.y += (targetY - this.cam.y) * lerp;
      this.cam.z += (targetZ - this.cam.z) * lerp;
    }

    project(x, y, z, w, h) {
      const dy = y - this.cam.y;
      if (dy <= 10) return null;
      const focal = this.cam.focal * (Math.min(w, h * 1.65) / 620);
      const scale = focal / dy;
      const sx = w * 0.5 + (x - this.cam.x) * scale;
      const sy = h * this.cam.horizonRatio + (this.cam.z - z) * scale;
      return { sx, sy, scale, dy };
    }

    // Inverse mapping from screen coordinates on the lane floor (z=0) to world (x, y)
    screenToFloor(sx, sy) {
      const w = this.canvas.width;
      const h = this.canvas.height;
      const dpr = w / Math.max(1, this.canvas.getBoundingClientRect().width);
      const cx = sx * dpr;
      const cy = sy * dpr;
      const horizonY = h * this.cam.horizonRatio;
      if (cy <= horizonY + 4) return null;

      const focal = this.cam.focal * (Math.min(w, h * 1.65) / 620);
      const scale = (cy - horizonY) / this.cam.z;
      const dy = focal / scale;
      const y = this.cam.y + dy;
      const x = this.cam.x + (cx - w * 0.5) / scale;
      return { x, y };
    }

    render(scene) {
      this.resize();
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;

      ctx.clearRect(0, 0, w, h);

      this._drawAlleyBackdrop(ctx, w, h);
      this._drawLaneSurface(ctx, w, h);
      this._drawPinsetterHood(ctx, w, h, scene.sweepProgress);

      if (scene.state === "AIMING" && scene.aim) {
        this._drawAimGuide(ctx, w, h, scene.aim, scene.ballProfile, scene.flickDrag);
      }

      if (scene.ball && scene.ball.trail && scene.ball.trail.length > 1) {
        this._drawBallTrail(ctx, w, h, scene.ball);
      }

      // Collect pins + ball for back-to-front painter sorting
      const drawables = [];
      for (let i = 0; i < scene.pins.length; i++) {
        const pin = scene.pins[i];
        if (!pin.removed) {
          drawables.push({ type: "pin", y: pin.y, obj: pin });
        }
      }
      if (scene.ball && !scene.ball.inPit) {
        drawables.push({ type: "ball", y: scene.ball.y, obj: scene.ball });
      }
      drawables.sort((a, b) => b.y - a.y);

      for (let i = 0; i < drawables.length; i++) {
        const item = drawables[i];
        if (item.type === "pin") {
          this._drawPin(ctx, w, h, item.obj);
        } else {
          this._drawBall(ctx, w, h, item.obj);
        }
      }

      // Sweep bar across front of pin deck when active
      if (scene.sweepProgress > 0) {
        this._drawSweepBar(ctx, w, h, scene.sweepProgress);
      }
    }

    _drawAlleyBackdrop(ctx, w, h) {
      const horizonY = h * this.cam.horizonRatio;
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, "#050914");
      skyGrad.addColorStop(0.35, "#0d1630");
      skyGrad.addColorStop(1, "#060911");
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Overhead ceiling glow strips
      ctx.save();
      for (let i = 0; i < 4; i++) {
        const y = horizonY * (0.18 + i * 0.18);
        const stripW = w * (0.58 - i * 0.09);
        const grad = ctx.createLinearGradient(w / 2 - stripW / 2, y, w / 2 + stripW / 2, y);
        grad.addColorStop(0, "rgba(56, 189, 248, 0)");
        grad.addColorStop(0.5, "rgba(56, 189, 248, 0.16)");
        grad.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(w / 2 - stripW / 2, y, stripW, 3);
      }
      ctx.restore();
    }

    _quad(ctx, w, h, x1, y1, x2, y2, x3, y3, x4, y4, fillStyle) {
      const p1 = this.project(x1, y1, 0, w, h);
      const p2 = this.project(x2, y2, 0, w, h);
      const p3 = this.project(x3, y3, 0, w, h);
      const p4 = this.project(x4, y4, 0, w, h);
      if (!p1 || !p2 || !p3 || !p4) return;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.lineTo(p3.sx, p3.sy);
      ctx.lineTo(p4.sx, p4.sy);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }

    _drawLaneSurface(ctx, w, h) {
      const yNear = Math.max(this.cam.y + 18, -70);
      const yFar = LANE.PIT_Y;

      // Outer dark approach/neighboring floor
      this._quad(ctx, w, h, -75, yNear, 75, yNear, 75, yFar, -75, yFar, "#0b1120");

      // Neon gutter outer bumper rails
      this._quad(ctx, w, h, -34, yNear, -30, yNear, -30, yFar, -34, yFar, "#1e293b");
      this._quad(ctx, w, h, 30, yNear, 34, yNear, 34, yFar, 30, yFar, "#1e293b");

      // Left & Right Gutters (up to kickbacks)
      this._quad(
        ctx, w, h,
        -LANE.GUTTER_OUTER, yNear, -LANE.HALF_WIDTH, yNear,
        -LANE.HALF_WIDTH, LANE.KICKBACK_START_Y, -LANE.GUTTER_OUTER, LANE.KICKBACK_START_Y,
        "#0f172a"
      );
      this._quad(
        ctx, w, h,
        LANE.HALF_WIDTH, yNear, LANE.GUTTER_OUTER, yNear,
        LANE.GUTTER_OUTER, LANE.KICKBACK_START_Y, LANE.HALF_WIDTH, LANE.KICKBACK_START_Y,
        "#0f172a"
      );

      // Neon cyan rail edge lines
      const railNearL = this.project(-LANE.GUTTER_OUTER, yNear, 0.5, w, h);
      const railFarL = this.project(-LANE.GUTTER_OUTER, yFar, 0.5, w, h);
      const railNearR = this.project(LANE.GUTTER_OUTER, yNear, 0.5, w, h);
      const railFarR = this.project(LANE.GUTTER_OUTER, yFar, 0.5, w, h);
      if (railNearL && railFarL && railNearR && railFarR) {
        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(railNearL.sx, railNearL.sy);
        ctx.lineTo(railFarL.sx, railFarL.sy);
        ctx.moveTo(railNearR.sx, railNearR.sy);
        ctx.lineTo(railFarR.sx, railFarR.sy);
        ctx.stroke();
        ctx.restore();
      }

      // Main wooden lane gradient
      const pNear = this.project(0, yNear, 0, w, h);
      const pFar = this.project(0, yFar, 0, w, h);
      if (pNear && pFar) {
        const woodGrad = ctx.createLinearGradient(0, pFar.sy, 0, pNear.sy);
        woodGrad.addColorStop(0, "#926234");
        woodGrad.addColorStop(0.28, "#c98b4c");
        woodGrad.addColorStop(0.65, "#dfb075");
        woodGrad.addColorStop(1, "#c89055");
        this._quad(
          ctx, w, h,
          -LANE.HALF_WIDTH, yNear, LANE.HALF_WIDTH, yNear,
          LANE.HALF_WIDTH, yFar, -LANE.HALF_WIDTH, yFar,
          woodGrad
        );
      }

      // Pin deck light maple contrast
      this._quad(
        ctx, w, h,
        -LANE.HALF_WIDTH, LANE.KICKBACK_START_Y, LANE.HALF_WIDTH, LANE.KICKBACK_START_Y,
        LANE.HALF_WIDTH, yFar, -LANE.HALF_WIDTH, yFar,
        "rgba(255, 244, 224, 0.16)"
      );

      // Subtle vertical wood planks (13 visual bands representing 39 boards)
      const boardCount = 13;
      const boardW = LANE.WIDTH / boardCount;
      ctx.save();
      for (let b = 1; b < boardCount; b++) {
        const bx = -LANE.HALF_WIDTH + b * boardW;
        const pbNear = this.project(bx, yNear, 0, w, h);
        const pbFar = this.project(bx, yFar, 0, w, h);
        if (!pbNear || !pbFar) continue;
        ctx.strokeStyle = b % 2 === 0 ? "rgba(92, 52, 18, 0.22)" : "rgba(255, 238, 210, 0.12)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pbNear.sx, pbNear.sy);
        ctx.lineTo(pbFar.sx, pbFar.sy);
        ctx.stroke();
      }
      ctx.restore();

      // Oil sheen highlight over front 40 ft (0..480)
      if (yNear < LANE.OIL_END_Y) {
        const oilStart = Math.max(0, yNear);
        const pOil1 = this.project(0, oilStart, 0, w, h);
        const pOil2 = this.project(0, LANE.OIL_END_Y, 0, w, h);
        if (pOil1 && pOil2) {
          const sheen = ctx.createLinearGradient(0, pOil2.sy, 0, pOil1.sy);
          sheen.addColorStop(0, "rgba(186, 230, 253, 0.02)");
          sheen.addColorStop(0.5, "rgba(186, 230, 253, 0.14)");
          sheen.addColorStop(1, "rgba(186, 230, 253, 0.05)");
          this._quad(
            ctx, w, h,
            -14, oilStart, 14, oilStart,
            14, LANE.OIL_END_Y, -14, LANE.OIL_END_Y,
            sheen
          );
        }
      }

      // Foul line
      if (yNear < 4) {
        this._quad(ctx, w, h, -LANE.HALF_WIDTH, -1.2, LANE.HALF_WIDTH, -1.2, LANE.HALF_WIDTH, 1.2, -LANE.HALF_WIDTH, 1.2, "#dc2626");
      }

      // Approach dots at y = -16
      if (yNear < -14) {
        const dotXs = [-15, -10, -5, 0, 5, 10, 15];
        for (const dx of dotXs) {
          const p = this.project(dx, -16, 0, w, h);
          if (!p) continue;
          ctx.beginPath();
          ctx.ellipse(p.sx, p.sy, Math.max(1.5, 0.65 * p.scale), Math.max(1, 0.35 * p.scale), 0, 0, Math.PI * 2);
          ctx.fillStyle = dx === 0 ? "#991b1b" : "#451a03";
          ctx.fill();
        }
      }

      // Targeting arrows at y = 180 (15 ft)
      const arrowXs = [-15, -10, -5, 0, 5, 10, 15];
      for (const ax of arrowXs) {
        const ay = LANE.ARROWS_Y - Math.abs(ax) * 0.9;
        const tip = this.project(ax, ay + 7, 0, w, h);
        const left = this.project(ax - 1.1, ay, 0, w, h);
        const right = this.project(ax + 1.1, ay, 0, w, h);
        if (!tip || !left || !right) continue;
        ctx.beginPath();
        ctx.moveTo(tip.sx, tip.sy);
        ctx.lineTo(right.sx, right.sy);
        ctx.lineTo(left.sx, left.sy);
        ctx.closePath();
        ctx.fillStyle = ax === 0 ? "rgba(185, 28, 28, 0.78)" : "rgba(69, 26, 3, 0.65)";
        ctx.fill();
      }

      // Kickback side walls at pin deck
      this._drawKickbackWall(ctx, w, h, -LANE.HALF_WIDTH - 0.8, -1);
      this._drawKickbackWall(ctx, w, h, LANE.HALF_WIDTH + 0.8, 1);
    }

    _drawKickbackWall(ctx, w, h, x, side) {
      const p1 = this.project(x, LANE.KICKBACK_START_Y, 0, w, h);
      const p2 = this.project(x, LANE.PIT_Y, 0, w, h);
      const p3 = this.project(x, LANE.PIT_Y, 18, w, h);
      const p4 = this.project(x, LANE.KICKBACK_START_Y, 18, w, h);
      if (!p1 || !p2 || !p3 || !p4) return;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.lineTo(p3.sx, p3.sy);
      ctx.lineTo(p4.sx, p4.sy);
      ctx.closePath();
      ctx.fillStyle = side < 0 ? "#1e293b" : "#273549";
      ctx.fill();
    }

    _drawPinsetterHood(ctx, w, h) {
      const pBL = this.project(-30, LANE.PIT_Y, 0, w, h);
      const pBR = this.project(30, LANE.PIT_Y, 0, w, h);
      const pTR = this.project(30, LANE.PIT_Y, 34, w, h);
      const pTL = this.project(-30, LANE.PIT_Y, 34, w, h);
      if (!pBL || !pBR || !pTR || !pTL) return;

      // Dark pit backdrop
      ctx.beginPath();
      ctx.moveTo(pBL.sx, pBL.sy);
      ctx.lineTo(pBR.sx, pBR.sy);
      ctx.lineTo(pTR.sx, pTR.sy);
      ctx.lineTo(pTL.sx, pTL.sy);
      ctx.closePath();
      ctx.fillStyle = "#030712";
      ctx.fill();

      // Glowing Pinsetter Masking Header above pit
      const mBL = this.project(-32, LANE.KICKBACK_START_Y + 6, 20, w, h);
      const mBR = this.project(32, LANE.KICKBACK_START_Y + 6, 20, w, h);
      const mTR = this.project(32, LANE.KICKBACK_START_Y + 6, 40, w, h);
      const mTL = this.project(-32, LANE.KICKBACK_START_Y + 6, 40, w, h);
      if (mBL && mBR && mTR && mTL) {
        const grad = ctx.createLinearGradient(0, mTL.sy, 0, mBL.sy);
        grad.addColorStop(0, "#1e1b4b");
        grad.addColorStop(1, "#0f172a");
        ctx.beginPath();
        ctx.moveTo(mBL.sx, mBL.sy);
        ctx.lineTo(mBR.sx, mBR.sy);
        ctx.lineTo(mTR.sx, mTR.sy);
        ctx.lineTo(mTL.sx, mTL.sy);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mBL.sx, mBL.sy);
        ctx.lineTo(mBR.sx, mBR.sy);
        ctx.stroke();

        // Neon lane sign
        const centerX = (mTL.sx + mTR.sx) * 0.5;
        const centerY = (mTL.sy + mBL.sy) * 0.52;
        const fontSize = Math.max(9, Math.round((mBL.sy - mTL.sy) * 0.42));
        ctx.save();
        ctx.font = `800 ${fontSize}px Inter, Segoe UI, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#38bdf8";
        ctx.shadowColor = "#38bdf8";
        ctx.shadowBlur = 10;
        ctx.fillText("LANE 07", centerX, centerY);
        ctx.restore();
      }
    }

    _drawSweepBar(ctx, w, h, progress) {
      // progress: 0 -> 1 (goes down, sweeps backward, rises)
      let zOffset = 22;
      let yPos = LANE.KICKBACK_START_Y - 6;
      if (progress < 0.25) {
        const t = progress / 0.25;
        zOffset = 22 * (1 - t);
      } else if (progress < 0.75) {
        const t = (progress - 0.25) / 0.5;
        zOffset = 0;
        yPos = LANE.KICKBACK_START_Y - 6 + t * 58;
      } else {
        const t = (progress - 0.75) / 0.25;
        zOffset = 22 * t;
        yPos = LANE.KICKBACK_START_Y + 52;
      }

      const bL = this.project(-LANE.HALF_WIDTH, yPos, zOffset, w, h);
      const bR = this.project(LANE.HALF_WIDTH, yPos, zOffset, w, h);
      const tR = this.project(LANE.HALF_WIDTH, yPos, zOffset + 4.5, w, h);
      const tL = this.project(-LANE.HALF_WIDTH, yPos, zOffset + 4.5, w, h);
      if (!bL || !bR || !tR || !tL) return;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bL.sx, bL.sy);
      ctx.lineTo(bR.sx, bR.sy);
      ctx.lineTo(tR.sx, tR.sy);
      ctx.lineTo(tL.sx, tL.sy);
      ctx.closePath();
      ctx.fillStyle = "#334155";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    _drawAimGuide(ctx, w, h, aim, ballProfile, flickDrag) {
      const startX = aim.posX;
      const startY = -22;
      const rad = (aim.angleDeg * Math.PI) / 180;
      const vx = Math.sin(rad);
      const vy = Math.cos(rad);

      // Draw curved predictive guide out to ~360 inches (30 ft)
      ctx.save();
      ctx.beginPath();
      const steps = 22;
      const maxT = 360;
      for (let i = 0; i <= steps; i++) {
        const dist = (i / steps) * maxT;
        const y = startY + vy * dist;
        // Subtle hint of hook direction
        const curve = Math.max(0, (dist - 120) / 240);
        const hookOffset = (aim.spin / 10) * ballProfile.hookPower * curve * curve * 9.5;
        const x = startX + vx * dist + hookOffset;
        const p = this.project(x, y, 0.4, w, h);
        if (!p) continue;
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
      ctx.stroke();
      ctx.restore();

      // If user is actively dragging back on the canvas, show slingshot indicator
      if (flickDrag && flickDrag.active) {
        const ballP = this.project(startX, startY, LANE.BALL_RADIUS, w, h);
        if (ballP) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(ballP.sx, ballP.sy);
          ctx.lineTo(flickDrag.currX, flickDrag.currY);
          ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
          ctx.lineWidth = 3;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(flickDrag.currX, flickDrag.currY, 7, 0, Math.PI * 2);
          ctx.fillStyle = "#fbbf24";
          ctx.fill();
          ctx.restore();
        }
      }
    }

    _drawBallTrail(ctx, w, h, ball) {
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < ball.trail.length; i++) {
        const pt = ball.trail[i];
        const p = this.project(pt.x, pt.y, 0.5, w, h);
        if (!p) continue;
        if (!started) {
          ctx.moveTo(p.sx, p.sy);
          started = true;
        } else {
          ctx.lineTo(p.sx, p.sy);
        }
      }
      ctx.strokeStyle = ball.profile.highlight + "55";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    _drawBall(ctx, w, h, ball) {
      const shadowP = this.project(ball.x, ball.y, 0, w, h);
      const centerP = this.project(ball.x, ball.y, ball.z + LANE.BALL_RADIUS, w, h);
      if (!centerP) return;

      const r = Math.max(3, LANE.BALL_RADIUS * centerP.scale);

      // Floor shadow
      if (shadowP) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(shadowP.sx, shadowP.sy, r * 0.98, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      // Sphere body with radial gradient
      const grad = ctx.createRadialGradient(
        centerP.sx - r * 0.3,
        centerP.sy - r * 0.35,
        r * 0.1,
        centerP.sx,
        centerP.sy,
        r
      );
      grad.addColorStop(0, ball.profile.highlight);
      grad.addColorStop(0.42, ball.profile.color1);
      grad.addColorStop(1, ball.profile.color2);

      ctx.beginPath();
      ctx.arc(centerP.sx, centerP.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Clip inside sphere for rotating finger holes & spin band
      ctx.clip();

      // Equator swirl band to show rotation
      const bandPhase = Math.sin(ball.rollPhase);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = Math.max(1, r * 0.14);
      ctx.beginPath();
      ctx.ellipse(
        centerP.sx,
        centerP.sy + bandPhase * r * 0.35,
        r * 0.95,
        Math.max(1, Math.abs(Math.cos(ball.rollPhase)) * r * 0.35),
        ball.yawAngle * 0.25,
        0,
        Math.PI * 2
      );
      ctx.stroke();

      // Three finger holes rotating with rollPhase
      const holeOffsetY = Math.sin(ball.rollPhase) * r * 0.55;
      const holeVisible = Math.cos(ball.rollPhase) > -0.25;
      if (holeVisible && r > 6) {
        const hx = centerP.sx + Math.sin(ball.yawAngle) * r * 0.28;
        const hy = centerP.sy + holeOffsetY;
        const hr = Math.max(1.2, r * 0.11);
        ctx.fillStyle = "rgba(2, 6, 23, 0.78)";

        const holes = [
          [hx - hr * 1.4, hy - hr * 1.1],
          [hx + hr * 1.4, hy - hr * 1.1],
          [hx, hy + hr * 1.9]
        ];
        for (const [px, py] of holes) {
          ctx.beginPath();
          ctx.arc(px, py, hr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    _drawPin(ctx, w, h, pin) {
      const baseP = this.project(pin.x, pin.y, pin.z, w, h);
      if (!baseP) return;

      // Ground shadow
      const shadowP = this.project(pin.x, pin.y, 0, w, h);
      if (shadowP) {
        const sr = Math.max(1.5, LANE.PIN_RADIUS * shadowP.scale);
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(
          shadowP.sx + Math.sin(pin.tilt) * Math.cos(pin.tiltDir) * sr * 1.6,
          shadowP.sy,
          sr * (1 + Math.sin(pin.tilt) * 1.5),
          sr * 0.45,
          0,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
        ctx.fill();
        ctx.restore();
      }

      // 3D top tip point in world space based on tilt & tiltDir
      const len = LANE.PIN_HEIGHT;
      const topX = pin.x + Math.sin(pin.tilt) * Math.cos(pin.tiltDir) * len;
      const topY = pin.y + Math.sin(pin.tilt) * Math.sin(pin.tiltDir) * len;
      const topZ = pin.z + Math.cos(pin.tilt) * len;
      const topP = this.project(topX, topY, topZ, w, h);
      if (!topP) return;

      const s = baseP.scale;
      const dx = topP.sx - baseP.sx;
      const dy = topP.sy - baseP.sy;
      const screenLen = Math.hypot(dx, dy);
      const angle = Math.atan2(dx, -dy);

      ctx.save();
      ctx.translate(baseP.sx, baseP.sy);
      ctx.rotate(angle);

      const hPx = Math.max(4, screenLen);
      const bellyW = Math.max(1.5, 2.38 * s);
      const baseW = Math.max(1.1, 1.12 * s);
      const neckW = Math.max(0.8, 0.88 * s);
      const headW = Math.max(1.0, 1.25 * s);

      // Pin silhouette (local coords: y=0 at base, y=-hPx at top)
      ctx.beginPath();
      ctx.moveTo(-baseW, 0);
      ctx.bezierCurveTo(-bellyW, -hPx * 0.25, -bellyW, -hPx * 0.52, -neckW, -hPx * 0.72);
      ctx.bezierCurveTo(-headW, -hPx * 0.85, -headW, -hPx * 0.98, 0, -hPx);
      ctx.bezierCurveTo(headW, -hPx * 0.98, headW, -hPx * 0.85, neckW, -hPx * 0.72);
      ctx.bezierCurveTo(bellyW, -hPx * 0.52, bellyW, -hPx * 0.25, baseW, 0);
      ctx.closePath();

      const pinGrad = ctx.createLinearGradient(-bellyW, 0, bellyW, 0);
      pinGrad.addColorStop(0, "#cbd5e1");
      pinGrad.addColorStop(0.35, "#ffffff");
      pinGrad.addColorStop(0.85, "#e2e8f0");
      pinGrad.addColorStop(1, "#94a3b8");
      ctx.fillStyle = pinGrad;
      ctx.fill();

      // Subtle outline
      ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Two classic red stripes around the neck
      if (hPx > 8) {
        ctx.fillStyle = "#dc2626";
        ctx.fillRect(-neckW * 1.02, -hPx * 0.74, neckW * 2.04, Math.max(1, hPx * 0.055));
        ctx.fillRect(-neckW * 1.05, -hPx * 0.65, neckW * 2.1, Math.max(1, hPx * 0.045));
      }

      ctx.restore();
    }
  }

  global.BowlingRenderer = BowlingRenderer;
})(typeof window !== "undefined" ? window : globalThis);
