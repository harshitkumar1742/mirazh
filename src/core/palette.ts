// MIRAZH palette — see planning/01-art-direction.md §2.1. Do not add colours here without updating that doc.
export const P = {
  salt: 0xf1ece1,
  bone: 0xcfc6b4,
  taupe: 0x8c8474,
  asphalt: 0x4a4640,
  shadowTeal: 0x2f4a52,
  ink: 0x1b1d1f,
  mint: 0x9cc5b3,
  apricot: 0xe8a77c,
  skyEnamel: 0xa9c4d4,
  cobalt: 0x1f4fa3,
  sulfur: 0xe6b81c,
  oxide: 0xa6452a,
  brine: 0xd98a94,
  signal: 0xc8321e,
  sodium: 0xffa24a,
  zenith: 0x6fa3c7,
  haze: 0xe9ddc6,
} as const;

/** The six factory paint colours. Traffic may only use these. */
export const FACTORY = [P.salt, P.mint, P.apricot, P.cobalt, P.sulfur, P.oxide];

/** World constants */
export const WORLD = {
  /** Old sea level: the tide line every man-made object carries. */
  tide: -1.1,
  seabed: -6,
  coastZ: 0,
  cityMinX: -380,
  cityMaxX: 380,
  cityMinZ: -720,
};
