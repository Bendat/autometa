export interface CafeWorld {
  open: boolean;
  member: boolean;
  total: number;
  paid: boolean;
  tip: number;
}

export const cafeWorldDefaults: CafeWorld = {
  open: false,
  member: false,
  total: 0,
  paid: false,
  tip: 0,
};
