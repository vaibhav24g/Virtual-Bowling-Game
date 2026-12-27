(function (global) {
  "use strict";

  // Standard bowling lane geometry in inches
  const LANE = {
    WIDTH: 41.5,
    HALF_WIDTH: 20.75,
    GUTTER_OUTER: 30.0,
    GUTTER_CENTER: 25.3,
    FOUL_LINE_Y: 0,
    ARROWS_Y: 180,     // 15 ft
    OIL_END_Y: 480,    // 40 ft
    HEADPIN_Y: 720,    // 60 ft
    KICKBACK_START_Y: 706,
    PIT_Y: 774,        // 64.5 ft
    BALL_RADIUS: 4.25,
    PIN_RADIUS: 2.38,
    PIN_HEIGHT: 15.0,
    ROW_DY: 10.3923,   // 12 * sqrt(3)/2
    PIN_DX: 12.0
  };

  const BALL_PROFILES = {
    cobalt: {
      name: "Cobalt Pearl",
      color1: "#3b82f6",
      color2: "#1d4ed8",
      highlight: "#93c5fd",
      mass: 15.0,
      hookPower: 1.0
    },
    crimson: {
      name: "Crimson Reactive",
      color1: "#f43f5e",
      color2: "#9f1239",
      highlight: "#fda4af",
      mass: 15.0,
      hookPower: 1.32
    },
    emerald: {
      name: "Emerald Urethane",
      color1: "#10b981",
      color2: "#047857",
      highlight: "#6ee7b7",
      mass: 14.5,
      hookPower: 0.78
    },
    obsidian: {
      name: "Obsidian Gold",
      color1: "#334155",
      color2: "#0f172a",
      highlight: "#fbbf24",
      mass: 16.5,
      hookPower: 1.05
    }
  };

  function createStandardPinRack() {
    const layout = [
      { id: 1, x: 0, y: LANE.HEADPIN_Y },
      { id: 2, x: -6, y: LANE.HEADPIN_Y + LANE.ROW_DY },
      { id: 3, x: 6, y: LANE.HEADPIN_Y + LANE.ROW_DY },
      { id: 4, x: -12, y: LANE.HEADPIN_Y + LANE.ROW_DY * 2 },
      { id: 5, x: 0, y: LANE.HEADPIN_Y + LANE.ROW_DY * 2 },
      { id: 6, x: 12, y: LANE.HEADPIN_Y + LANE.ROW_DY * 2 },
      { id: 7, x: -18, y: LANE.HEADPIN_Y + LANE.ROW_DY * 3 },
      { id: 8, x: -6, y: LANE.HEADPIN_Y + LANE.ROW_DY * 3 },
      { id: 9, x: 6, y: LANE.HEADPIN_Y + LANE.ROW_DY * 3 },
      { id: 10, x: 18, y: LANE.HEADPIN_Y + LANE.ROW_DY * 3 }
    ];

    return layout.map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      tilt: 0,       // 0 = upright, PI/2 = flat on lane
      tiltDir: 0,    // direction vector angle of fall
      tiltVel: 0,
      spinAngle: 0,
      spinVel: 0,
      standing: true, // true until knocked down
      fallen: false,  // true once tipped past point of no return
      removed: false, // true if swept or fell deep into pit
      mass: 3.5,
      hitTimer: 0
    }));
  }

  function createBall(startX, aimDeg, powerPct, spinLevel, profileKey) {
    const profile = BALL_PROFILES[profileKey] || BALL_PROFILES.cobalt;
    // Speed in inches/sec: 35% -> ~185 in/s (10.5 mph), 100% -> ~385 in/s (21.9 mph)
    const speed = 135 + (powerPct / 100) * 255;
    const rad = (aimDeg * Math.PI) / 180;

    return {
      x: startX,
      y: -22, // behind foul line
      z: 0,
      vx: Math.sin(rad) * speed,
      vy: Math.cos(rad) * speed,
      spin: spinLevel, // -10 .. +10
      remainingHook: Math.abs(spinLevel) * 1.0,
      rollPhase: 0,
      yawAngle: 0,
      inGutter: false,
      inPit: false,
      mass: profile.mass,
      hookPower: profile.hookPower,
      profile,
      initialMph: (speed / 17.6).toFixed(1),
      hitAnyPin: false,
      trail: []
    };
  }

  function getLaneFriction(y) {
    // Oiled front 40 ft (0..460), smooth ramp to dry backend (460..530)
    if (y <= 430) return 0.042;
    if (y >= 530) return 0.235;
    const t = (y - 430) / 100;
    const smooth = t * t * (3 - 2 * t);
    return 0.042 + smooth * (0.235 - 0.042);
  }

  function stepSimulation(sim, dt, events) {
    const substeps = 4;
    const h = dt / substeps;
    const ball = sim.ball;
    const pins = sim.pins;

    for (let s = 0; s < substeps; s++) {
      // 1. Update ball motion
      if (ball && !ball.inPit) {
        if (!ball.inGutter) {
          const mu = getLaneFriction(ball.y);
          // Slight forward speed drag
          const drag = 1 - mu * 0.14 * h;
          ball.vx *= drag;
          ball.vy *= drag;

          // Skid-hook-roll lateral force
          if (Math.abs(ball.spin) > 0.05 && ball.remainingHook > 0 && ball.y > 0) {
            const sign = Math.sign(ball.spin);
            const spinStrength = Math.abs(ball.spin) / 10;
            // Stronger hook on dry backend
            const backendFactor = mu > 0.08 ? 1.0 : 0.22;
            const hookAccel = sign * spinStrength * ball.hookPower * 420 * mu * backendFactor;
            ball.vx += hookAccel * h;

            // Consume angular momentum as ball hooks into roll
            const hookUsed = spinStrength * mu * 12.5 * h;
            ball.remainingHook = Math.max(0, ball.remainingHook - hookUsed);
          }

          ball.x += ball.vx * h;
          ball.y += ball.vy * h;

          // Check gutter entry (before pin deck kickbacks)
          if (ball.y < LANE.KICKBACK_START_Y && Math.abs(ball.x) > LANE.HALF_WIDTH + 0.35) {
            ball.inGutter = true;
            ball.vx = 0;
            ball.x = Math.sign(ball.x) * LANE.GUTTER_CENTER;
            if (events && events.onGutter) events.onGutter();
          } else if (ball.y >= LANE.KICKBACK_START_Y) {
            // Side kickback bounce if ball hits side wall
            const limit = LANE.HALF_WIDTH + 0.6 - LANE.BALL_RADIUS * 0.2;
            if (Math.abs(ball.x) > limit) {
              ball.x = Math.sign(ball.x) * limit;
              ball.vx *= -0.4;
            }
          }
        } else {
          // Rolling down the gutter channel
          ball.x += (Math.sign(ball.x) * LANE.GUTTER_CENTER - ball.x) * Math.min(1, 14 * h);
          ball.vy *= 1 - 0.18 * h;
          ball.y += ball.vy * h;
        }

        const speed = Math.hypot(ball.vx, ball.vy);
        ball.rollPhase += (speed / LANE.BALL_RADIUS) * h;
        ball.yawAngle += ball.spin * 0.65 * h;

        if (ball.y > LANE.PIT_Y + 24) {
          ball.inPit = true;
          if (events && events.onBallPit) events.onBallPit();
        }
      }

      // 2. Ball vs Pin collisions
      if (ball && !ball.inPit && !ball.inGutter) {
        for (let i = 0; i < pins.length; i++) {
          const pin = pins[i];
          if (pin.removed) continue;

          // Effective collision radius widens slightly as pin falls
          const pinEffR = LANE.PIN_RADIUS + Math.sin(pin.tilt) * 2.2;
          const dx = pin.x - ball.x;
          const dy = pin.y - ball.y;
          const distSq = dx * dx + dy * dy;
          const minDist = LANE.BALL_RADIUS + pinEffR;

          if (distSq < minDist * minDist && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;

            // Separate overlap
            const overlap = minDist - dist;
            pin.x += nx * overlap * 0.85;
            pin.y += ny * overlap * 0.85;
            ball.x -= nx * overlap * 0.15;
            ball.y -= ny * overlap * 0.15;

            // Relative velocity along normal
            const rvx = pin.vx - ball.vx;
            const rvy = pin.vy - ball.vy;
            const velAlongNormal = rvx * nx + rvy * ny;

            if (velAlongNormal < 0) {
              const restitution = 0.72;
              const j = (-(1 + restitution) * velAlongNormal) / (1 / ball.mass + 1 / pin.mass);

              const impulseX = j * nx;
              const impulseY = j * ny;

              // Tangential throw from ball spin/angle
              const tx = -ny;
              const ty = nx;
              const spinThrow = ball.spin * 3.8;

              pin.vx += impulseX / pin.mass + tx * spinThrow;
              pin.vy += impulseY / pin.mass + ty * spinThrow;
              pin.vz += Math.min(110, Math.abs(j / pin.mass) * 0.24);

              ball.vx -= (impulseX / ball.mass) * 0.88;
              ball.vy -= (impulseY / ball.mass) * 0.88;

              if (pin.standing) {
                pin.standing = false;
                pin.fallen = true;
                pin.tiltDir = Math.atan2(pin.vy, pin.vx);
                pin.tiltVel = Math.max(5.5, Math.min(18, Math.hypot(pin.vx, pin.vy) * 0.045));
                pin.spinVel = (Math.random() - 0.5) * 14;
              } else {
                pin.tiltVel += 3.5;
              }

              ball.hitAnyPin = true;
              if (pin.hitTimer <= 0) {
                pin.hitTimer = 0.08;
                if (events && events.onPinHit) {
                  events.onPinHit(Math.min(1, Math.hypot(pin.vx, pin.vy) / 280));
                }
              }
            }
          }
        }
      }

      // 3. Pin vs Pin collisions
      for (let i = 0; i < pins.length; i++) {
        const a = pins[i];
        if (a.removed) continue;

        for (let j = i + 1; j < pins.length; j++) {
          const b = pins[j];
          if (b.removed) continue;

          // Active falling pins sweep a wider footprint
          const rA = LANE.PIN_RADIUS + Math.sin(a.tilt) * 4.4;
          const rB = LANE.PIN_RADIUS + Math.sin(b.tilt) * 4.4;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;
          const minDist = rA + rB;

          if (distSq < minDist * minDist && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = minDist - dist;

            // Only push standing pin harder if hit by moving/falling pin
            a.x -= nx * overlap * 0.5;
            a.y -= ny * overlap * 0.5;
            b.x += nx * overlap * 0.5;
            b.y += ny * overlap * 0.5;

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const relNorm = rvx * nx + rvy * ny;

            // Also transfer tipping momentum if one pin is falling into a standing pin
            const aMoving = !a.standing && (Math.hypot(a.vx, a.vy) > 16 || a.tiltVel > 2.2);
            const bMoving = !b.standing && (Math.hypot(b.vx, b.vy) > 16 || b.tiltVel > 2.2);

            if (relNorm < 0 || aMoving || bMoving) {
              const restitution = 0.62;
              const impulseMag = relNorm < 0 ? (-(1 + restitution) * relNorm) * 0.5 : 18;

              a.vx -= impulseMag * nx;
              a.vy -= impulseMag * ny;
              b.vx += impulseMag * nx;
              b.vy += impulseMag * ny;

              const knockThreshold = 24;
              if (b.standing && (Math.hypot(b.vx, b.vy) > knockThreshold || aMoving)) {
                b.standing = false;
                b.fallen = true;
                b.tiltDir = Math.atan2(ny, nx);
                b.tiltVel = Math.max(4.8, Math.hypot(b.vx, b.vy) * 0.042);
                b.vz = Math.max(b.vz, 28);
                b.spinVel = (Math.random() - 0.5) * 12;
                if (b.hitTimer <= 0) {
                  b.hitTimer = 0.09;
                  if (events && events.onPinHit) {
                    events.onPinHit(Math.min(0.9, Math.hypot(b.vx, b.vy) / 240));
                  }
                }
              }

              if (a.standing && (Math.hypot(a.vx, a.vy) > knockThreshold || bMoving)) {
                a.standing = false;
                a.fallen = true;
                a.tiltDir = Math.atan2(-ny, -nx);
                a.tiltVel = Math.max(4.8, Math.hypot(a.vx, a.vy) * 0.042);
                a.vz = Math.max(a.vz, 28);
                a.spinVel = (Math.random() - 0.5) * 12;
                if (a.hitTimer <= 0) {
                  a.hitTimer = 0.09;
                  if (events && events.onPinHit) {
                    events.onPinHit(Math.min(0.9, Math.hypot(a.vx, a.vy) / 240));
                  }
                }
              }
            }
          }
        }
      }

      // 4. Integrate pin motion, gravity, kickback walls, and settling
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.removed) continue;
        if (p.hitTimer > 0) p.hitTimer = Math.max(0, p.hitTimer - h);

        if (!p.standing) {
          p.x += p.vx * h;
          p.y += p.vy * h;
          p.z += p.vz * h;
          p.vz -= 386 * h; // gravity in inches/s^2

          if (p.z <= 0) {
            p.z = 0;
            if (p.vz < -35) {
              p.vz = -p.vz * 0.35;
            } else {
              p.vz = 0;
            }
            // Floor friction
            const floorDrag = Math.exp(-3.4 * h);
            p.vx *= floorDrag;
            p.vy *= floorDrag;
          } else {
            // Air drag
            p.vx *= 1 - 0.2 * h;
            p.vy *= 1 - 0.2 * h;
          }

          // Tilt toward horizontal (PI/2)
          if (p.tilt < Math.PI / 2) {
            p.tiltVel += 18 * h;
            p.tilt = Math.min(Math.PI / 2, p.tilt + p.tiltVel * h);
            if (p.tilt >= Math.PI / 2) {
              p.tiltVel *= 0.2;
            }
          }

          p.spinAngle += p.spinVel * h;
          p.spinVel *= Math.exp(-2.8 * h);

          // Kickback side walls (allows lively messenger pins!)
          if (p.y >= LANE.KICKBACK_START_Y - 12 && p.y <= LANE.PIT_Y) {
            const wallX = LANE.HALF_WIDTH + 0.5;
            if (Math.abs(p.x) > wallX) {
              p.x = Math.sign(p.x) * wallX;
              p.vx = -p.vx * 0.62;
              p.tiltDir = Math.atan2(p.vy, p.vx);
            }
          } else if (Math.abs(p.x) > LANE.GUTTER_OUTER - 1) {
            p.x = Math.sign(p.x) * (LANE.GUTTER_OUTER - 1);
            p.vx = -p.vx * 0.3;
          }

          // Drop into pit behind pin deck
          if (p.y > LANE.PIT_Y + 6) {
            p.removed = true;
          }
        }
      }
    }

    // Record ball trail sparingly for smooth visual effect
    if (ball && !ball.inPit && ball.y > -10) {
      const last = ball.trail[ball.trail.length - 1];
      if (!last || ball.y - last.y > 14) {
        ball.trail.push({ x: ball.x, y: ball.y });
        if (ball.trail.length > 36) ball.trail.shift();
      }
    }
  }

  function isSimulationSettled(sim) {
    if (sim.ball && !sim.ball.inPit) {
      const ballSpeed = Math.hypot(sim.ball.vx, sim.ball.vy);
      if (ballSpeed > 18) return false;
    }

    for (let i = 0; i < sim.pins.length; i++) {
      const p = sim.pins[i];
      if (p.removed || p.standing) continue;
      const spd = Math.hypot(p.vx, p.vy);
      if (spd > 10 || p.z > 0.5 || p.tilt < Math.PI / 2 - 0.08) {
        return false;
      }
    }
    return true;
  }

  const api = {
    LANE,
    BALL_PROFILES,
    createStandardPinRack,
    createBall,
    stepSimulation,
    isSimulationSettled
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.BowlingPhysics = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
