/**
 * Visual style of the Monza world.
 *  'maquette'  (default): technical scale model / digital twin — no vegetation, no satellite or natural terrain;
 *               the supplied geometry is kept (track layout, elevation, buildings) and re-dressed with technical
 *               materials, a designed plinth, integrated light lines and a telemetry layer.
 *  'realistic': the previous photo-real look (procedural forest, HD ground textures, holographic frontier).
 * Both paths stay in the code; switch here.
 */
export type MonzaStyle = 'maquette' | 'realistic';
export const MONZA_STYLE: MonzaStyle = 'maquette';

/** role of each material of the supplied Monza model (by material name) */
export type MaterialRole =
  | 'base-field'   // grass-shader: infield / verges / paved run-off strips (near-white strip mask)
  | 'base-outer'   // top_new, top_B: terrain around the circuit (satellite imagery in the original)
  | 'base-gravel'  // sand: gravel traps
  | 'base-edge'    // grs_brd, brd2, shadow_serraglio: decal strips between grass and track / baked shadow
  | 'asphalt'      // apsh-shader-*: paved track
  | 'pitlane'      // asph-pitlane
  | 'kerb'         // curb-shader, curb-NM
  | 'line'         // whiteline: painted lines
  | 'groove'       // groove*: rubbered racing-line decals
  | 'structure'    // buildings, boxes, bridges, paddock, light towers
  | 'stand'        // grandstands
  | 'stand-detail' // gstand-alpha: alpha-cut grandstand details (railings, roof trusses)
  | 'barrier'      // tyres, walls, guard rails / metal structures
  | 'fence'        // fences1/2, grille: alpha-cut catch fences
  | 'glass'        // glass_B
  | 'hide';        // vegetation, flags, ads, antennas, parked vehicles, misc alpha clutter

const ROLES: [RegExp, MaterialRole][] = [
  [/^(hedge|flag|adv_add|antennas|vehicles|misc_alpha|misc_alphatest|metals-alpha)/i, 'hide'],
  [/^gstand-alpha/i, 'stand-detail'],
  [/^(fences1|fences2|grille)/i, 'fence'],
  [/^grass-shader/i, 'base-field'],
  [/^(top_new|top_b)/i, 'base-outer'],
  [/^sand/i, 'base-gravel'],
  [/^(grs_brd|brd2|shadow_serraglio)/i, 'base-edge'],
  [/^asph-pitlane/i, 'pitlane'],
  [/^apsh/i, 'asphalt'],
  [/^curb/i, 'kerb'],
  [/^whiteline/i, 'line'],
  [/^groove/i, 'groove'],
  [/^glass/i, 'glass'],
  [/^gstand/i, 'stand'],
  [/^(tyres|walls|wall2|metals)/i, 'barrier'],
  [/^(misc1|objects1|serraglio|box|bridges|paddk|lights)/i, 'structure'],
];

export function materialRole(name: string): MaterialRole {
  for (const [re, role] of ROLES) if (re.test(name)) return role;
  return 'structure';
}

/**
 * Maquette plinth: the terrain surface is kept up to `keep` metres outside the circuit region (inner terrain +
 * paved surface + racing-line interior, see boundary.ts) and cut cleanly there; the plinth walls / lip follow
 * that iso-line of the distance field. `band` is the tiny transition kept for the shader (no hologram).
 */
export const MAQUETTE = {
  keep: 70, band: 1,
  /** calm plinth outline: stands/buildings within keep + 25 m join the model; closing 60 m fills bays, opening 35 m removes bumps */
  shape: { structures: 25, close: 60, open: 35 },
};
