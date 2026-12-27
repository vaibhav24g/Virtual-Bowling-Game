(function () {
  "use strict";

  const Scoring = window.BowlingScoring;
  const AudioEngine = window.BowlingAudio;

  const canvas = document.getElementById("bowling-canvas");
  const engineErrorOverlay = document.getElementById("engine-error-overlay");

  if (!window.THREE || !window.CANNON || !window.BowlingPhysics3D || !window.BowlingRenderer3D) {
    if (engineErrorOverlay) engineErrorOverlay.classList.remove("hidden");
    return;
  }

  const Physics3D = window.BowlingPhysics3D;
  const Renderer3D = window.BowlingRenderer3D;
  const { LANE } = Physics3D;

  // DOM refs
  const scoreboardRowsEl = document.getElementById("scoreboard-rows");
  const pinDiagramEl = document.getElementById("pin-diagram");
  const turnBadgeEl = document.getElementById("turn-badge");
  const highScoreBadgeEl = document.getElementById("high-score-badge");
  const teleSpeedEl = document.getElementById("tele-speed");
  const teleHookEl = document.getElementById("tele-hook");
  const telePinsEl = document.getElementById("tele-pins");
  const aimHintEl = document.getElementById("aim-hint");
  const calloutBannerEl = document.getElementById("callout-banner");
  const calloutTextEl = document.getElementById("callout-text");
  const calloutSubEl = document.getElementById("callout-sub");
  const gameOverOverlayEl = document.getElementById("game-over-overlay");
  const gameOverSummaryEl = document.getElementById("gameover-summary");
  const helpOverlayEl = document.getElementById("help-overlay");

  const sliderSpin = document.getElementById("slider-spin");
  const sliderPower = document.getElementById("slider-power");
  const valPos = document.getElementById("val-pos");
  const valAim = document.getElementById("val-aim");
  const aimGaugeMarker = document.getElementById("aim-gauge-marker");
  const valSpin = document.getElementById("val-spin");
  const valPower = document.getElementById("val-power");
  const powerBarFill = document.getElementById("power-bar-fill");
  const btnThrow = document.getElementById("btn-throw");
  const btnZeroSpin = document.getElementById("btn-zero-spin");

  const btnCamera = document.getElementById("btn-camera");
  const btnSound = document.getElementById("btn-sound");
  const btnHelp = document.getElementById("btn-help");
  const btnCloseHelp = document.getElementById("btn-close-help");
  const btnNewGame = document.getElementById("btn-new-game");
  const btnPlayAgain = document.getElementById("btn-play-again");
  const ballSwatches = document.querySelectorAll(".ball-swatch");

  const CAMERA_MODES = ["follow", "broadcast", "low"];
  const CAMERA_LABELS = { follow: "Cam: Follow", broadcast: "Cam: Broadcast", low: "Cam: Low" };
  let cameraModeIdx = 0;

  const audio = new AudioEngine();
  const renderer = new Renderer3D(canvas);
  const physics = new Physics3D.BowlingPhysicsWorld({
    onPinHit: (intensity, pos) => {
      audio.playPinHit(intensity);
      if (intensity > 0.35) {
        renderer.spawnPinBurst(pos, intensity);
      }
    },
    onGutterDrop: () => {
      audio.playGutter();
    }
  });

  const HIGH_SCORE_KEY = "strikezone_3d_high_score_v1";
  const DEFAULT_READY_POWER = 82;
  const MIN_PULLBACK_Z = 0.12;
  const MAX_PULLBACK_Z = 0.88;
  const MIN_THROW_POWER = 35;
  const MAX_THROW_POWER = 100;
  const MAX_AIM_DEG = 10;
  const MAX_POS_X = 0.40;

  const state = {
    player: null,
    phase: "AIMING", // AIMING | ROLLING | PIN_SETTLING | SWEEPING | GAME_OVER
    ballKey: "cobalt",
    aim: {
      posX: 0,
      ballZ: LANE.BALL_START_Z,
      angleDeg: 0,
      spin: 0,
      powerPct: DEFAULT_READY_POWER
    },
    standingBeforeRoll: 10,
    rollTimer: 0,
    settleTimer: 0,
    sweepProgress: 0,
    sweepApplied: false,
    pendingResetRack: false,
    charging: false,
    chargeDir: 1,
    holdStartTime: 0,
    drag: {
      active: false,
      hovered: false,
      pointerId: null,
      anchorX: 0,
      anchorZ: LANE.BALL_START_Z,
      pullbackZ: 0,
      sufficientDrag: false
    },
    highScore: Number(localStorage.getItem(HIGH_SCORE_KEY) || 0),
    calloutTimeout: null,
    keysDown: new Set()
  };

  function startNewGame() {
    audio.stopRoll();
    state.player = Scoring.createPlayerState("Player 1");

    state.phase = "AIMING";
    state.standingBeforeRoll = 10;
    state.sweepProgress = 0;
    state.sweepApplied = false;
    state.pendingResetRack = false;
    state.charging = false;

    state.aim.posX = 0;
    state.aim.ballZ = LANE.BALL_START_Z;
    state.aim.angleDeg = 0;
    state.aim.powerPct = DEFAULT_READY_POWER;
    resetDragState(true);

    physics.clearBall();
    physics.resetPins(false);

    teleSpeedEl.textContent = "-- mph";
    teleHookEl.textContent = formatSpinLabel(state.aim.spin);
    gameOverOverlayEl.classList.add("hidden");
    hideCallout();
    syncUI();
    renderScoreboard();
    renderPinDiagram();
    updateTurnUI();
  }

  function formatSpinLabel(spin) {
    if (Math.abs(spin) < 0.25) return "Straight";
    return spin < 0 ? `${Math.abs(spin).toFixed(1)} Left` : `${spin.toFixed(1)} Right`;
  }

  function updateCanvasCursor() {
    canvas.classList.toggle("dragging-ball", state.drag.active);
    canvas.classList.toggle("hover-ball", !state.drag.active && state.drag.hovered);
  }

  function resetDragState(restoreReadyPower = true) {
    state.drag.active = false;
    state.drag.pointerId = null;
    state.drag.pullbackZ = 0;
    state.drag.sufficientDrag = false;
    state.aim.ballZ = LANE.BALL_START_Z;
    if (restoreReadyPower) {
      state.aim.powerPct = DEFAULT_READY_POWER;
    }
    updateCanvasCursor();
  }

  function syncUI() {
    sliderSpin.value = String(state.aim.spin.toFixed(1));
    const displayPower = Math.max(0, Math.min(100, Math.round(state.aim.powerPct)));
    sliderPower.value = String(Math.max(MIN_THROW_POWER, displayPower));

    const inches = Math.round((state.aim.posX / 0.0254) * 2) / 2;
    if (Math.abs(inches) < 0.5) valPos.textContent = "Center";
    else valPos.textContent = inches < 0 ? `${Math.abs(inches).toFixed(0)}" L` : `${inches.toFixed(0)}" R`;

    const deg = state.aim.angleDeg;
    if (Math.abs(deg) < 0.15) {
      valAim.textContent = "0.0°";
    } else {
      valAim.textContent = `${Math.abs(deg).toFixed(1)}° ${deg < 0 ? "L" : "R"}`;
    }
    if (aimGaugeMarker) {
      const pct = 50 + (deg / MAX_AIM_DEG) * 46;
      aimGaugeMarker.style.left = `${Math.max(4, Math.min(96, pct))}%`;
    }

    valSpin.textContent = formatSpinLabel(state.aim.spin);
    teleHookEl.textContent = formatSpinLabel(state.aim.spin);

    valPower.textContent = `${displayPower}%`;
    powerBarFill.style.width = `${displayPower}%`;
  }

  function setControlsDisabled(disabled) {
    sliderSpin.disabled = disabled;
    sliderPower.disabled = disabled;
    btnThrow.disabled = disabled;
    btnZeroSpin.disabled = disabled;
  }

  function updateTurnUI() {
    const active = state.player;
    if (!active) return;

    const frameDisplay = Math.min(10, active.currentFrame + 1);
    const standing = physics.getStandingPinIds().length;
    telePinsEl.textContent = String(standing);

    if (state.phase === "GAME_OVER") {
      turnBadgeEl.textContent = "Game Complete";
      setControlsDisabled(true);
      aimHintEl.classList.add("hidden");
      state.drag.hovered = false;
      updateCanvasCursor();
    } else {
      turnBadgeEl.textContent = `${active.name} • Frame ${frameDisplay}`;
      const locked = state.phase !== "AIMING";
      setControlsDisabled(locked);
      aimHintEl.classList.toggle("hidden", locked);
      if (locked) {
        state.drag.hovered = false;
        updateCanvasCursor();
      }
    }

    highScoreBadgeEl.textContent = `Best: ${state.highScore}`;
  }

  function renderPinDiagram() {
    const standingSet = new Set(physics.getStandingPinIds());
    const rows = [
      [7, 8, 9, 10],
      [4, 5, 6],
      [2, 3],
      [1]
    ];

    pinDiagramEl.innerHTML = "";
    for (const row of rows) {
      const rowEl = document.createElement("div");
      rowEl.className = "pin-row";
      for (const id of row) {
        const dot = document.createElement("div");
        dot.className = standingSet.has(id) ? "pin-dot" : "pin-dot down";
        dot.title = `Pin ${id}`;
        rowEl.appendChild(dot);
      }
      pinDiagramEl.appendChild(rowEl);
    }
  }

  function renderScoreboard() {
    scoreboardRowsEl.innerHTML = "";
    const player = state.player;
    if (!player) return;

    const { cumulative, totalScore } = Scoring.computeFrameScores(player);
    const row = document.createElement("div");
    const isActive = state.phase !== "GAME_OVER";
    row.className = `score-row${isActive ? " active-player" : ""}`;

    const nameCell = document.createElement("div");
    nameCell.className = `player-cell${isActive ? " active-dot" : ""}`;
    nameCell.textContent = player.name;
    row.appendChild(nameCell);

    for (let f = 0; f < 10; f++) {
      const frame = player.frames[f];
      const isTenth = f === 9;
      const symbols = Scoring.formatRollSymbols(frame, isTenth);

      const cell = document.createElement("div");
      const isCurr = isActive && player.currentFrame === f;
      cell.className = `frame-cell${isTenth ? " frame-10" : ""}${isCurr ? " current-frame" : ""}`;

      const rollsEl = document.createElement("div");
      rollsEl.className = "frame-rolls";

      symbols.forEach((sym, rIdx) => {
        const box = document.createElement("div");
        box.className = "roll-box";
        if (sym === "X") box.classList.add("strike");
        else if (sym === "/") box.classList.add("spare");
        else if (rIdx === 0 && frame.splitOnFirst && sym !== "") box.classList.add("split");
        box.textContent = sym;
        rollsEl.appendChild(box);
      });

      const totalEl = document.createElement("div");
      totalEl.className = "frame-total";
      totalEl.textContent = cumulative[f] !== null ? String(cumulative[f]) : "";

      cell.appendChild(rollsEl);
      cell.appendChild(totalEl);
      row.appendChild(cell);
    }

    const finalCell = document.createElement("div");
    finalCell.className = "total-cell";
    finalCell.innerHTML = `<span>Total</span>${totalScore}`;
    row.appendChild(finalCell);

    scoreboardRowsEl.appendChild(row);
  }

  function showCallout(title, sub = "", duration = 1750) {
    if (state.calloutTimeout) clearTimeout(state.calloutTimeout);
    calloutTextEl.textContent = title;
    calloutSubEl.textContent = sub;
    calloutBannerEl.classList.remove("hidden");
    state.calloutTimeout = setTimeout(hideCallout, duration);
  }

  function hideCallout() {
    calloutBannerEl.classList.add("hidden");
  }

  function throwBall(launchZ = state.aim.ballZ) {
    if (state.phase !== "AIMING") return;

    const clampedPower = Math.max(MIN_THROW_POWER, Math.min(MAX_THROW_POWER, state.aim.powerPct));
    state.charging = false;
    state.standingBeforeRoll = physics.getStandingPinIds().length;
    const meta = physics.launchBall(
      state.aim.posX,
      state.aim.angleDeg,
      state.aim.spin,
      clampedPower,
      state.ballKey,
      launchZ
    );

    state.phase = "ROLLING";
    state.rollTimer = 0;

    teleSpeedEl.textContent = `${meta.initialMph} mph`;
    teleHookEl.textContent = formatSpinLabel(state.aim.spin);
    updateTurnUI();
    audio.startRoll();
  }

  function finalizeRoll() {
    audio.stopRoll();
    const standingAfterIds = physics.getStandingPinIds();
    const knocked = Math.max(0, state.standingBeforeRoll - standingAfterIds.length);
    const activePlayer = state.player;
    const prevFrameIdx = activePlayer.currentFrame;

    const result = Scoring.recordRoll(activePlayer, knocked, standingAfterIds);

    if (result.outcome === "strike") {
      // Check consecutive strikes for Double / Turkey!
      const prevFrame = prevFrameIdx > 0 ? activePlayer.frames[prevFrameIdx - 1] : null;
      const isDouble = prevFrame && prevFrame.rolls[0] === 10;
      const prev2Frame = prevFrameIdx > 1 ? activePlayer.frames[prevFrameIdx - 2] : null;
      const isTurkey = isDouble && prev2Frame && prev2Frame.rolls[0] === 10;
      const label = isTurkey ? "TURKEY!" : isDouble ? "DOUBLE!" : "STRIKE!";
      showCallout(label, "Crushed all 10 pins!");
      audio.playOutcome("strike");
    } else if (result.outcome === "spare") {
      showCallout("SPARE!", `Picked up ${knocked}`);
      audio.playOutcome("spare");
    } else if (result.outcome === "split") {
      showCallout("SPLIT!", `${standingAfterIds.length} tough pins left`);
    } else if (result.outcome === "gutter") {
      showCallout("GUTTER!", "No pins knocked");
    } else if (knocked > 0) {
      showCallout(`${knocked} PIN${knocked === 1 ? "" : "S"}!`, `${standingAfterIds.length} remaining`, 1150);
    }

    renderScoreboard();
    renderPinDiagram();
    telePinsEl.textContent = String(standingAfterIds.length);

    if (result.gameFinished) {
      finishMatch();
      return;
    }

    state.pendingResetRack = result.resetRack;
    state.phase = "SWEEPING";
    state.sweepProgress = 0;
    state.sweepApplied = false;
    audio.playSweep();
    updateTurnUI();
  }

  function finishMatch() {
    state.phase = "GAME_OVER";
    physics.clearBall();
    updateTurnUI();
    audio.playOutcome("gameover");

    const finalScore = Scoring.computeFrameScores(state.player).totalScore;
    if (finalScore > state.highScore) {
      state.highScore = finalScore;
      localStorage.setItem(HIGH_SCORE_KEY, String(state.highScore));
    }
    highScoreBadgeEl.textContent = `Best: ${state.highScore}`;

    gameOverSummaryEl.innerHTML = "";
    const row = document.createElement("div");
    row.className = "summary-row";
    row.innerHTML = `<span>Final Score</span><span>${finalScore} pts</span>`;
    gameOverSummaryEl.appendChild(row);

    gameOverOverlayEl.classList.remove("hidden");
  }

  function advanceAfterSweep() {
    physics.clearBall();

    state.phase = "AIMING";
    state.sweepProgress = 0;
    state.sweepApplied = false;

    // Restore ball to starting position for the next throw
    state.aim.posX = 0;
    state.aim.angleDeg = 0;
    resetDragState(true);
    syncUI();

    renderPinDiagram();
    renderScoreboard();
    updateTurnUI();
  }

  // Controls & Input Events
  sliderSpin.addEventListener("input", () => {
    if (state.phase !== "AIMING") return;
    state.aim.spin = parseFloat(sliderSpin.value);
    syncUI();
  });

  sliderPower.addEventListener("input", () => {
    if (state.phase !== "AIMING") return;
    state.aim.powerPct = parseFloat(sliderPower.value);
    syncUI();
  });

  btnZeroSpin.addEventListener("click", () => {
    if (state.phase !== "AIMING") return;
    state.aim.spin = 0;
    syncUI();
  });

  // Hold BOWL button to charge power, or quick-click to throw at slider power
  btnThrow.addEventListener("pointerdown", () => {
    if (state.phase !== "AIMING") return;
    state.charging = true;
    state.chargeDir = 1;
    state.holdStartTime = performance.now();
  });

  function releaseChargeThrow() {
    if (state.charging) {
      state.charging = false;
      throwBall(LANE.BALL_START_Z);
    }
  }

  window.addEventListener("pointerup", releaseChargeThrow);
  window.addEventListener("pointercancel", releaseChargeThrow);

  ballSwatches.forEach((btn) => {
    btn.addEventListener("click", () => {
      ballSwatches.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.ballKey = btn.dataset.ball;
    });
  });

  btnCamera.addEventListener("click", () => {
    cameraModeIdx = (cameraModeIdx + 1) % CAMERA_MODES.length;
    const mode = CAMERA_MODES[cameraModeIdx];
    renderer.setCameraMode(mode);
    btnCamera.textContent = CAMERA_LABELS[mode];
  });

  btnSound.addEventListener("click", () => {
    const next = !audio.enabled;
    audio.setEnabled(next);
    btnSound.textContent = next ? "🔊" : "🔇";
    btnSound.setAttribute("aria-pressed", String(next));
  });

  btnHelp.addEventListener("click", () => helpOverlayEl.classList.remove("hidden"));
  btnCloseHelp.addEventListener("click", () => helpOverlayEl.classList.add("hidden"));
  btnNewGame.addEventListener("click", () => startNewGame());
  btnPlayAgain.addEventListener("click", () => startNewGame());

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (!helpOverlayEl.classList.contains("hidden")) {
      if (e.key === "Escape") helpOverlayEl.classList.add("hidden");
      return;
    }

    if (state.phase !== "AIMING") return;

    state.keysDown.add(e.code);

    if (e.code === "Space") {
      e.preventDefault();
      if (!state.charging && !state.drag.active) {
        state.charging = true;
        state.chargeDir = 1;
        state.holdStartTime = 0;
        state.aim.powerPct = 40;
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    state.keysDown.delete(e.code);
    if (e.code === "Space" && state.charging) {
      e.preventDefault();
      state.charging = false;
      throwBall();
    }
  });

  // Raycasted 3D Ball Drag-and-Release Controls (Mouse & Touch)
  canvas.addEventListener("pointerdown", (e) => {
    if (state.phase !== "AIMING" || state.drag.active) return;

    // Only select if pointer hits the 3D bowling ball directly
    if (!renderer.isPointerOnBall(e.clientX, e.clientY)) return;

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {
      // Ignore if pointer capture is unsupported
    }

    const hit = renderer.screenToLaneApproach(e.clientX, e.clientY);
    state.drag.active = true;
    state.drag.hovered = true;
    state.drag.pointerId = e.pointerId;
    state.drag.anchorX = state.aim.posX;
    state.drag.anchorZ = hit ? hit.z : LANE.BALL_START_Z;
    state.drag.pullbackZ = 0;
    state.drag.sufficientDrag = false;
    state.aim.ballZ = LANE.BALL_START_Z;
    state.aim.powerPct = 0;

    updateCanvasCursor();
    syncUI();
  });

  canvas.addEventListener("pointermove", (e) => {
    const canInteract = state.phase === "AIMING";

    if (!state.drag.active) {
      const hovered = canInteract ? renderer.isPointerOnBall(e.clientX, e.clientY) : false;
      if (hovered !== state.drag.hovered) {
        state.drag.hovered = hovered;
        updateCanvasCursor();
      }
      return;
    }

    if (!canInteract || e.pointerId !== state.drag.pointerId) return;

    const hit = renderer.screenToLaneApproach(e.clientX, e.clientY);
    if (!hit || hit.z > renderer.camera.position.z - 0.2) return;

    // Backward drag (+Z toward camera) builds power
    const rawPullback = hit.z - state.drag.anchorZ;
    const pullbackZ = Math.max(0, Math.min(MAX_PULLBACK_Z, rawPullback));

    // Horizontal drag controls ball follow & aim direction (calibrated across the pin deck)
    const dx = hit.x - state.drag.anchorX;
    const targetX = Math.max(-MAX_POS_X, Math.min(MAX_POS_X, state.drag.anchorX + dx * 0.48));
    const aimDeg = Math.max(-MAX_AIM_DEG, Math.min(MAX_AIM_DEG, dx * 5.2));

    state.aim.posX = targetX;
    state.aim.angleDeg = aimDeg;
    state.aim.ballZ = LANE.BALL_START_Z + pullbackZ * 0.85;
    state.drag.pullbackZ = pullbackZ;

    if (pullbackZ >= MIN_PULLBACK_Z) {
      const ratio = (pullbackZ - MIN_PULLBACK_Z) / (MAX_PULLBACK_Z - MIN_PULLBACK_Z);
      state.aim.powerPct = MIN_THROW_POWER + ratio * (MAX_THROW_POWER - MIN_THROW_POWER);
      state.drag.sufficientDrag = true;
    } else {
      state.aim.powerPct = Math.round((pullbackZ / MIN_PULLBACK_Z) * (MIN_THROW_POWER - 1));
      state.drag.sufficientDrag = false;
    }

    syncUI();
  });

  function finishBallDrag(e, isCancel) {
    if (!state.drag.active || e.pointerId !== state.drag.pointerId) return;

    try {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch (_) {
      // Ignore if already released
    }

    const shouldThrow =
      !isCancel &&
      state.drag.sufficientDrag &&
      state.phase === "AIMING";

    if (shouldThrow) {
      const launchZ = state.aim.ballZ;
      state.drag.active = false;
      state.drag.hovered = false;
      state.drag.pointerId = null;
      state.drag.pullbackZ = 0;
      state.drag.sufficientDrag = false;
      updateCanvasCursor();
      throwBall(launchZ);
    } else {
      resetDragState(true);
      syncUI();
    }
  }

  canvas.addEventListener("pointerup", (e) => finishBallDrag(e, false));
  canvas.addEventListener("pointercancel", (e) => finishBallDrag(e, true));
  canvas.addEventListener("lostpointercapture", (e) => finishBallDrag(e, true));
  canvas.addEventListener("pointerleave", () => {
    if (!state.drag.active && state.drag.hovered) {
      state.drag.hovered = false;
      updateCanvasCursor();
    }
  });
  window.addEventListener("resize", () => renderer.resize());

  // Main Animation & Physics Loop
  let lastTime = performance.now();

  function tick(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (state.phase === "AIMING") {
      if (!state.drag.active) {
        // Continuous smooth keyboard adjustments (accessibility)
        let changed = false;
        if (state.keysDown.has("ArrowLeft") || state.keysDown.has("KeyA")) {
          state.aim.posX = Math.max(-MAX_POS_X, state.aim.posX - 0.55 * dt);
          changed = true;
        }
        if (state.keysDown.has("ArrowRight") || state.keysDown.has("KeyD")) {
          state.aim.posX = Math.min(MAX_POS_X, state.aim.posX + 0.55 * dt);
          changed = true;
        }
        if (state.keysDown.has("ArrowUp") || state.keysDown.has("KeyW")) {
          state.aim.angleDeg = Math.min(MAX_AIM_DEG, state.aim.angleDeg + 12 * dt);
          changed = true;
        }
        if (state.keysDown.has("ArrowDown") || state.keysDown.has("KeyS")) {
          state.aim.angleDeg = Math.max(-MAX_AIM_DEG, state.aim.angleDeg - 12 * dt);
          changed = true;
        }
        if (state.keysDown.has("KeyQ")) {
          state.aim.spin = Math.max(-10, state.aim.spin - 12 * dt);
          changed = true;
        }
        if (state.keysDown.has("KeyE")) {
          state.aim.spin = Math.min(10, state.aim.spin + 12 * dt);
          changed = true;
        }

        // Power charging oscillation when holding Space or BOWL
        if (state.charging && performance.now() - state.holdStartTime > 120) {
          state.aim.powerPct += state.chargeDir * 72 * dt;
          if (state.aim.powerPct >= MAX_THROW_POWER) {
            state.aim.powerPct = MAX_THROW_POWER;
            state.chargeDir = -1;
          } else if (state.aim.powerPct <= MIN_THROW_POWER) {
            state.aim.powerPct = MIN_THROW_POWER;
            state.chargeDir = 1;
          }
          changed = true;
        }

        if (changed) {
          syncUI();
        }
      }
    } else if (state.phase === "ROLLING") {
      state.rollTimer += dt;
      physics.step(dt);

      if (physics.ball && physics.ballMeta) {
        const speed = physics.ball.velocity.length();
        audio.updateRoll(Math.min(1.1, speed / 8.5), physics.ballMeta.inGutter);
        if (physics.ballMeta.inPit || speed < 0.2) {
          audio.stopRoll();
        }
      }

      if ((state.rollTimer > 0.75 && physics.isEverythingSettled()) || state.rollTimer > 6.5) {
        state.phase = "PIN_SETTLING";
        state.settleTimer = 0;
        audio.stopRoll();
      }
    } else if (state.phase === "PIN_SETTLING") {
      state.settleTimer += dt;
      physics.step(dt);
      if (state.settleTimer >= 0.42) {
        finalizeRoll();
      }
    } else if (state.phase === "SWEEPING") {
      state.sweepProgress += dt / 0.85;
      if (!state.sweepApplied && state.sweepProgress >= 0.45) {
        state.sweepApplied = true;
        physics.resetPins(!state.pendingResetRack);
      }
      if (state.sweepProgress >= 1) {
        advanceAfterSweep();
      }
    }

    renderer.render(
      {
        phase: state.phase,
        ballKey: state.ballKey,
        aim: state.aim,
        sweepProgress: state.sweepProgress,
        charging: state.charging,
        ballSelected: state.drag.active,
        ballHovered: state.drag.hovered,
        sufficientDrag: state.drag.sufficientDrag,
        anchorX: state.drag.anchorX
      },
      physics,
      dt
    );

    requestAnimationFrame(tick);
  }

  startNewGame();
  requestAnimationFrame(tick);
})();
