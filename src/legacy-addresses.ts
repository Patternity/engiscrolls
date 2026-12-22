/**
 * Addresses published by the retired registry (#/scroll/<owner>/<id> and the
 * static scroll/<owner>/<id>/ pages), mapped once to the repository IDs of the
 * same scrolls, now certified with EngiScrolls 3.1. The list is frozen: new
 * scrolls only have 3.1 addresses.
 */
export const legacyAddresses: Readonly<Record<string, number>> = {
  '249921293/engineering-scroll-authoring': 1496461643,
  '249921293/micromascot-engine-integration': 1505437416,
  '49353940/expressive-native-ui-design': 1499188042,
  '49353940/linecore-led-games-scroll': 1496556157,
  '49353940/screenglow-hardware-driver-development': 1499501698,
};
