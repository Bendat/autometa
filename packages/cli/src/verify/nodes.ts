/**
 * How specific a node id is, as `nodeRank` ranks scopes: a module over its group over the root, and a deeper
 * module over a shallower one. Only the order matters.
 */
export const rankOf = (node: string): number => {
  const depth = node === "root" ? 0 : node.split("/").length;
  return depth === 0 ? 0 : depth === 1 ? 100 : 100 + depth * 100;
};
