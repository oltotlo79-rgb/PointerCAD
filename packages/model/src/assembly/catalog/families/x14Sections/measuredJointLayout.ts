export const MEASURED_JOINT_PLATE_SIDES = ['left', 'right'] as const;
export const MEASURED_JOINT_HOLE_COUNT = 4;

// Each opening adds the shaft, head and bored nut as three terminal solids.
const FASTENER_BODIES_PER_HOLE = 3;
export const MEASURED_JOINT_BODY_COUNT = MEASURED_JOINT_PLATE_SIDES.length
  + MEASURED_JOINT_HOLE_COUNT * FASTENER_BODIES_PER_HOLE;
