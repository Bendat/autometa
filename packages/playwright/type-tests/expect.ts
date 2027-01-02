// Exact type equality for the claims: `claim<Equal<A, B>>()` compiles only when A and B are the same type.
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export declare function claim<T extends true>(): void;
/** Stands in for a value of a type, in a claim. */
export declare function some<T>(): T;
