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
  reach: 0.78, standoff: 0.27, climbUp: 1.95, climbDown: 2.3, climbSide: 1.75, minimumGrip: 0.1,
  leapUp: 6.4, leapSide: 6.2, leapOut: 4.6,
  hangEnter: -0.5, hangLeave: -0.32,
  // stamina: seconds to exhaustion on ordinary holds, and accelerations (m/s2) that defeat a hand and both hands
  staminaMoss: 70, staminaStone: 24, staminaRecovery: 2.6,
  handLooseAcceleration: 62, throwAcceleration: 105, throwDelay: 0.5,
  // drawing a stay
  drawReach: 2.2, drawPulse: 1.15, drawPulses: 7, drawBreakAcceleration: 38,
});
export type PlayerParams = ReturnType<typeof createParams>;
