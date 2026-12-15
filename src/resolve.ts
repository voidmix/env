export type EnvScope = "shared" | "server" | "client";

// A spread keeps the parent tuple but can replace individual schema groups.
declare class Source<P> {
  protected readonly original: P;
}
type RestoredGroup<
  Shape,
  D,
  S extends EnvScope,
  Merged = ResolveFields<[D], S>,
> = [Shape, Merged] extends [Merged, Shape]
  ? S extends keyof D
    ? D[S]
    : {}
  : Shape;

type Declared<P> =
  P extends Source<infer D>
    ? D
    : P extends { extends: Source<infer D> }
      ? { extends: Parents<D> } & {
          [S in keyof P & EnvScope]: RestoredGroup<P[S], D, S>;
        }
      : P;

type Own<P, S extends EnvScope> =
  P extends Record<S, infer Shape> ? { [K in keyof Shape]: [S, Shape[K]] } : {};

type Merge<Low, High> = Omit<Low, keyof High> & High;
type Local<P> = Merge<
  Own<P, "shared">,
  Merge<Own<P, "server">, Own<P, "client">>
>;
type Parents<P> = P extends { extends: infer T extends readonly unknown[] }
  ? number extends T["length"]
    ? []
    : T
  : [];

// Read from right to left so each name only needs to be picked once.
type Entries<
  Pending extends readonly unknown[],
  Result = {},
  Seen extends PropertyKey = never,
> = Pending extends readonly [...infer Rest, infer P]
  ? Entries<
      [...Rest, ...Parents<Declared<P>>],
      Result & Omit<Local<Declared<P>>, Seen>,
      Seen | keyof Local<Declared<P>>
    >
  : Result;

type Select<T, S extends EnvScope> = {
  readonly [
    K in keyof T as T[K] extends [S, unknown] ? K : never
  ]: T[K] extends [S, infer V] ? V : never;
};
export type ResolveFields<
  Pending extends readonly unknown[],
  S extends EnvScope = EnvScope,
> = Select<Entries<Pending>, S>;
export type ComposedPreset<P> = Omit<P, EnvScope | "extends"> & {
  readonly extends: Parents<Declared<P>> & Source<Declared<P>>;
} & Source<Declared<P>> & {
    readonly [S in EnvScope]: ResolveFields<[P], S>;
  };
export type DefinePreset<Base> = <const P extends Base>(
  preset: P,
) => P extends { extends: readonly [unknown, ...unknown[]] }
  ? ComposedPreset<P>
  : P;
