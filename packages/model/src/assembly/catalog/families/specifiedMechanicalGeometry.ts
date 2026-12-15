// Model-side bounds for the box/cylinder and swept-tool operations used by the two P-14 families.
// NFR-RE-3 fixes the kernel coincidence distance. The kernel also rejects solids below 1e-9 mm³.
const MIN_SEPARATION_MM = 1e-7;
const MIN_SOLID_VOLUME_MM3 = 1e-9;

export function hasMechanicalClearance(distance: number): boolean {
  return Number.isFinite(distance) && distance > MIN_SEPARATION_MM;
}

export function canBuildMechanicalVolume(volume: number): boolean {
  return Number.isFinite(volume) && volume >= MIN_SOLID_VOLUME_MM3;
}
