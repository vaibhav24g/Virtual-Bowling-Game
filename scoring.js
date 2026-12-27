(function (global) {
  "use strict";

  // Standard 10-pin layout adjacency / columns for split detection
  // Pins 1..10 positions (x in inches, row)
  const PIN_COORDS = {
    1: { x: 0, row: 0 },
    2: { x: -6, row: 1 },
    3: { x: 6, row: 1 },
    4: { x: -12, row: 2 },
    5: { x: 0, row: 2 },
    6: { x: 12, row: 2 },
    7: { x: -18, row: 3 },
    8: { x: -6, row: 3 },
    9: { x: 6, row: 3 },
    10: { x: 18, row: 3 }
  };

  // Neighbor pairs considered adjacent (not a split if connected)
  const ADJACENT_PAIRS = [
    [1, 2], [1, 3],
    [2, 3], [2, 4], [2, 5],
    [3, 5], [3, 6],
    [4, 5], [4, 7], [4, 8],
    [5, 6], [5, 8], [5, 9],
    [6, 9], [6, 10],
    [7, 8], [8, 9], [9, 10]
  ];

  function isSplitConfiguration(standingIds) {
    if (!standingIds || standingIds.length < 2) return false;
    // By official rules, a split requires the headpin (1) to be down
    if (standingIds.includes(1)) return false;

    const set = new Set(standingIds);
    const visited = new Set();
    const queue = [standingIds[0]];
    visited.add(standingIds[0]);

    while (queue.length > 0) {
      const curr = queue.shift();
      for (const [a, b] of ADJACENT_PAIRS) {
        if (a === curr && set.has(b) && !visited.has(b)) {
          visited.add(b);
          queue.push(b);
        } else if (b === curr && set.has(a) && !visited.has(a)) {
          visited.add(a);
          queue.push(a);
        }
      }
    }

    return visited.size < standingIds.length;
  }

  function createPlayerState(name) {
    const frames = [];
    for (let i = 0; i < 10; i++) {
      frames.push({
        rolls: [],
        splitOnFirst: false
      });
    }
    return {
      name,
      frames,
      currentFrame: 0, // 0..9
      finished: false
    };
  }

  function getRemainingPinsForNextRoll(player) {
    if (player.finished) return 0;
    const fIdx = player.currentFrame;
    const frame = player.frames[fIdx];
    const r = frame.rolls;

    if (fIdx < 9) {
      if (r.length === 0) return 10;
      return 10 - r[0];
    }

    // 10th frame
    if (r.length === 0) return 10;
    if (r.length === 1) {
      return r[0] === 10 ? 10 : 10 - r[0];
    }
    if (r.length === 2) {
      if (r[0] === 10) {
        return r[1] === 10 ? 10 : 10 - r[1];
      }
      if (r[0] + r[1] === 10) {
        return 10;
      }
      return 0;
    }
    return 0;
  }

  function shouldResetDeckAfterRoll(player, pinsKnocked, standingPinIds) {
    // Returns true if the frame ended OR if 10th frame earned a fresh rack
    if (player.finished) return true;
    const fIdx = player.currentFrame;
    const frame = player.frames[fIdx];
    const r = frame.rolls;

    if (fIdx < 9) {
      return r.length === 0; // wait, called AFTER recording? Let's write recordRoll to return transition info cleanly.
    }
    return false;
  }

  function recordRoll(player, pinsKnocked, standingPinIds) {
    if (player.finished) {
      throw new Error("Player has already finished all 10 frames.");
    }

    const fIdx = player.currentFrame;
    const frame = player.frames[fIdx];
    const maxPins = getRemainingPinsForNextRoll(player);
    const clamped = Math.max(0, Math.min(maxPins, Math.round(pinsKnocked)));

    const isFirstRollOfRack =
      frame.rolls.length === 0 ||
      (fIdx === 9 && frame.rolls.length === 1 && frame.rolls[0] === 10) ||
      (fIdx === 9 && frame.rolls.length === 2 && (frame.rolls[0] + frame.rolls[1] === 10 || frame.rolls[1] === 10));

    if (isFirstRollOfRack && frame.rolls.length === 0 && standingPinIds) {
      frame.splitOnFirst = isSplitConfiguration(standingPinIds);
    }

    frame.rolls.push(clamped);

    let frameComplete = false;
    let resetRack = false;
    let outcome = "open"; // strike | spare | gutter | split | open

    if (fIdx < 9) {
      if (frame.rolls.length === 1) {
        if (clamped === 10) {
          frameComplete = true;
          resetRack = true;
          outcome = "strike";
        } else {
          outcome = clamped === 0 ? "gutter" : frame.splitOnFirst ? "split" : "open";
        }
      } else {
        frameComplete = true;
        resetRack = true;
        if (frame.rolls[0] + frame.rolls[1] === 10) {
          outcome = "spare";
        } else if (clamped === 0) {
          outcome = "gutter";
        }
      }
    } else {
      // 10th frame logic
      const r = frame.rolls;
      if (r.length === 1) {
        if (r[0] === 10) {
          resetRack = true;
          outcome = "strike";
        } else {
          outcome = clamped === 0 ? "gutter" : frame.splitOnFirst ? "split" : "open";
        }
      } else if (r.length === 2) {
        if (r[0] === 10) {
          if (r[1] === 10) {
            resetRack = true;
            outcome = "strike";
          } else {
            outcome = clamped === 0 ? "gutter" : "open";
          }
        } else if (r[0] + r[1] === 10) {
          resetRack = true;
          outcome = "spare";
        } else {
          frameComplete = true;
          resetRack = true;
          outcome = clamped === 0 ? "gutter" : "open";
        }
      } else if (r.length === 3) {
        frameComplete = true;
        resetRack = true;
        if (clamped === 10) {
          outcome = "strike";
        } else if (r[0] === 10 && r[1] < 10 && r[1] + r[2] === 10) {
          outcome = "spare";
        } else if (clamped === 0) {
          outcome = "gutter";
        }
      }
    }

    if (frameComplete) {
      if (fIdx === 9) {
        player.finished = true;
      } else {
        player.currentFrame += 1;
      }
    }

    return {
      pinsKnocked: clamped,
      frameIndex: fIdx,
      frameComplete,
      resetRack,
      outcome,
      gameFinished: player.finished
    };
  }

  function computeFrameScores(player) {
    // Flatten rolls with their frame index to look ahead cleanly
    const allRolls = [];
    const frameStartIndex = [];

    for (let f = 0; f < 10; f++) {
      frameStartIndex[f] = allRolls.length;
      const rolls = player.frames[f].rolls;
      for (let r = 0; r < rolls.length; r++) {
        allRolls.push(rolls[r]);
      }
    }

    const cumulative = new Array(10).fill(null);
    let runningTotal = 0;

    for (let f = 0; f < 10; f++) {
      const rolls = player.frames[f].rolls;
      const idx = frameStartIndex[f];

      if (f < 9) {
        if (rolls.length === 0) break;
        if (rolls[0] === 10) {
          // Strike needs 2 bonus rolls
          if (idx + 2 < allRolls.length) {
            runningTotal += 10 + allRolls[idx + 1] + allRolls[idx + 2];
            cumulative[f] = runningTotal;
          } else {
            break;
          }
        } else if (rolls.length === 2) {
          if (rolls[0] + rolls[1] === 10) {
            // Spare needs 1 bonus roll
            if (idx + 2 < allRolls.length) {
              runningTotal += 10 + allRolls[idx + 2];
              cumulative[f] = runningTotal;
            } else {
              break;
            }
          } else {
            runningTotal += rolls[0] + rolls[1];
            cumulative[f] = runningTotal;
          }
        } else {
          break;
        }
      } else {
        // 10th frame complete check
        const isTenthDone =
          (rolls.length === 2 && rolls[0] + rolls[1] < 10) ||
          rolls.length === 3;
        if (isTenthDone) {
          const sum = rolls.reduce((acc, v) => acc + v, 0);
          runningTotal += sum;
          cumulative[f] = runningTotal;
        }
      }
    }

    const lastCompleted = cumulative.reduce((best, val) => (val !== null ? val : best), 0);
    return {
      cumulative,
      totalScore: lastCompleted
    };
  }

  function formatRollSymbols(frame, isTenth) {
    const r = frame.rolls;
    if (!isTenth) {
      const s1 = r[0] === undefined ? "" : r[0] === 10 ? "X" : r[0] === 0 ? "-" : String(r[0]);
      let s2 = "";
      if (r[1] !== undefined) {
        if (r[0] + r[1] === 10) s2 = "/";
        else if (r[1] === 0) s2 = "-";
        else s2 = String(r[1]);
      }
      return [s1, s2];
    }

    // 10th frame: 3 boxes
    const s1 = r[0] === undefined ? "" : r[0] === 10 ? "X" : r[0] === 0 ? "-" : String(r[0]);
    let s2 = "";
    if (r[1] !== undefined) {
      if (r[0] === 10) {
        s2 = r[1] === 10 ? "X" : r[1] === 0 ? "-" : String(r[1]);
      } else if (r[0] + r[1] === 10) {
        s2 = "/";
      } else {
        s2 = r[1] === 0 ? "-" : String(r[1]);
      }
    }
    let s3 = "";
    if (r[2] !== undefined) {
      if (r[2] === 10) {
        // Check if spare after non-strike roll 2
        if (r[0] === 10 && r[1] < 10 && r[1] + r[2] === 10) s3 = "/";
        else s3 = "X";
      } else if (r[0] === 10 && r[1] < 10 && r[1] + r[2] === 10) {
        s3 = "/";
      } else if (r[2] === 0) {
        s3 = "-";
      } else {
        s3 = String(r[2]);
      }
    }
    return [s1, s2, s3];
  }

  const api = {
    PIN_COORDS,
    isSplitConfiguration,
    createPlayerState,
    getRemainingPinsForNextRoll,
    recordRoll,
    computeFrameScores,
    formatRollSymbols
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.BowlingScoring = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
