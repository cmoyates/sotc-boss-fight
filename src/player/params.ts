/** Every tunable of the player in one flat object, so the playground can show sliders for it. SI units. */
export const createParams = () => ({
  // body
  height: 1.75, radius: 0.28,
  // ground
  walkSpeed: 1.6, jogSpeed: 5, sprintSpeed: 9.2, topSpeed: 22,
  groundAcceleration: 30, sprintAcceleration: 11, brakeAcceleration: 26, reverseAcceleration: 44, turnRate: 9.5,
  slopeGain: 0.95, slopeUphillCost: 0.55, overspeedDrag: 0.9, overspeedDragSquared: 0.035,
  walkableDegrees: 48, stepHeight: 0.42, snapDistance: 0.34,
  // air
  gravity: 19.6, jumpVelocity: 7.75, jumpForward: 0.5, shortHopGravity: 2.3, coyoteTime: 0.12, jumpBuffer: 0.12,
  airAcceleration: 13, airAccelerationFast: 7, magnetism: 1.5, airTopSpeed: 6.5, terminalVelocity: 48,
  wallJumpUp: 6.6, wallJumpOut: 5.2,
  // landing
  rollWindow: 0.24, softImpact: 7.5, hardImpact: 17, tumbleImpact: 21,
  // slide
  slideFriction: 0.13, slideDrag: 0.0145, slideSteer: 1.7, slideBoost: 1.6,
  // climbing
  reach: 0.78, standoff: 0.27, climbUp: 1.15, climbDown: 1.55, climbSide: 1.1, minimumGrip: 0.1,
  leapUp: 6.4, leapSide: 6.2, leapOut: 4.6, leapStamina: 0.13,
  hangEnter: -0.5, hangLeave: -0.32,
  // stamina: seconds of ordinary climbing on moss and on bare stone, and seconds to recover on a floor
  staminaMoss: 45, staminaStone: 21, staminaRecovery: 2.6,
  // keeping still on moss: the grip that counts as moss, how much strength comes back at most, and the seconds a full recovery would take
  restGrip: 0.7, restCeiling: 0.75, restRecovery: 9,
  // shaking, m/s2 at the hands. Measured on the real rig (tests/player/loads.ts): a footfall reaches the trunk as 11-12, a violent
  // mood as 12-27, a swinging shin as 25-30. From `shakeFrom` climbing fades out; a resting stick braces and holds `braceHold` times more.
  shakeFrom: 7, shakeFull: 16, handLooseAcceleration: 18, braceHold: 1.9, pushPatience: 0.75, throwDelay: 0.5, throwAfter: 0.75,
  shakeDrain: 4, shakeDrainBraced: 0.8,
  // drawing a stay
  drawReach: 2.2, drawPulse: 1.15, drawPulses: 12, drawBreakAcceleration: 15, drawBreakAfter: 0.3, drawBraceHold: 2.4, drawDrain: 24,
});
export type PlayerParams = ReturnType<typeof createParams>;
