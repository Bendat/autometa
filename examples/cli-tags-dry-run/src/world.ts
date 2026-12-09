/** What a scenario's steps share: the one record the `cafe` fixture builds afresh for every scenario. */
export interface CafeWorld {
  open: boolean;
  member: boolean;
  total: number;
  paid: boolean;
  tip: number;
}

export const newCafeWorld = (): CafeWorld => ({
  open: false,
  member: false,
  total: 0,
  paid: false,
  tip: 0,
});
