import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { compile, options, typeTests } from "./type-tests-harness";

describe("the cost of type-checking a large suite", () => {
  const generated: string[] = [];
  afterAll(() => {
    for (const file of generated) {
      rmSync(file, { force: true });
    }
  });

  function measure(stepsPerModule: number, siblings = "0", packs = "0", brings = "0"): { diagnostics: string[]; instantiations: number } {
    const out = join(typeTests, "stress", `suite.gen.${stepsPerModule}.${siblings}.${packs}.${brings}.ts`);
    generated.push(out);
    execFileSync(process.execPath, [join(typeTests, "stress", "gen.mjs")], {
      env: { ...process.env, STEPS_PER_MODULE: String(stepsPerModule), SIBLINGS: siblings, PACKS: packs, BRINGS: brings, OUT: out },
      stdio: "pipe",
    });
    expect(existsSync(out)).toBe(true);
    const { options: compilerOptions } = options();
    return compile([join(typeTests, "support.ts"), join(typeTests, "schema.ts"), out], compilerOptions);
  }

  it("is linear in the number of steps and stays under a budget at 300 steps", () => {
    const small = measure(5);
    const large = measure(10);
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    // 30 modules x 10 steps = 300 steps. The 150 steps between the two runs cost about 72,000 instantiations on
    // TypeScript 5.9.3 when this was written (143,899 for all 300 over the baseline; the design's prototype measured
    // 155,005). The budget leaves room for another compiler version. The fixed cost of loading the libraries is
    // left out: the type tests read the package's sources, which load the runner's types for the executor.
    expect(large.instantiations - small.instantiations).toBeLessThan(200_000);
    // Doubling the steps must roughly double the work (the fixed cost of loading the libraries is in both).
    expect(large.instantiations / small.instantiations).toBeLessThan(2.2);
  }, 240_000);

  it("stays linear and under a budget when every group and module reads its siblings through layers (D-81)", () => {
    const small = measure(5, "1");
    const large = measure(10, "1");
    const control = measure(10, "control");
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    expect(control.diagnostics).toEqual([]);
    // Measured on TypeScript 5.9.3 when this was written: 581,906 instantiations for the layered suite against 507,034
    // for the same fixtures with no layering (1.15 times). The design's prototype measured 1.5 times on its stand-in
    // core. Another compiler version counts differently, so this leaves room.
    expect(large.instantiations - small.instantiations).toBeLessThan(200_000);
    expect(large.instantiations / control.instantiations).toBeLessThan(2.5);
  }, 240_000);

  it("stays linear and under a budget when a pack is attached to every group and another to every module (slice 5)", () => {
    const small = measure(5, "0", "1");
    const large = measure(10, "0", "1");
    const control = measure(10);
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    // Measured on TypeScript 5.9.3 when this was written: small about 594,500 and large 626,146 instantiations with the packs
    // against 508,265 without (40 attachments: 10 groups with a pack that states its needs, 30 modules with a pack
    // anchored on the root, which is the dearer check because it compares the root's whole world). So the steps cost
    // about 31,600 for 150 more steps, the attachments about 117,900, and the whole is 1.23 times the suite without.
    // TypeScript 5.4.5 is not asserted here (this repo type-checks the tests with one compiler): by hand it counts
    // 2,402,830 against 1,305,102, 1.84 times, about 26,000 per anchored attachment. The bounds are about 1.5 to 2 times
    // the measured numbers, so an attachment check that grew by half would fail. Measured again when a pack's need could
    // be met by the node's own `fixtures` (the check became two branches): 177,740 instantiations over the control before,
    // 181,683 after (2% more), so that bound is 200,000. Measured once more when the default of `F` became a brand (so that a dictionary
    // a `fixtures` method returns is checked): 192,462 (6% more than 181,683), still under 200,000. Measured again when an
    // anchored pack's need left out `ensure` and `is` (`AnchorNeed`, D-75): 129,939 over the control (small 687,777 and large
    // 722,057 against 592,118 without), where the same suite measured 190,192 before that change. The steps and layers
    // measurements do not move. The bound stays at 200,000, and the ratio bound at 1.4. Measured again when a matcher could
    // narrow its subject (`Narrowing`, D-101): the packs figure stays at 129,939 over the control, the steps figure went from
    // 31,545 to 31,785 and the layers figure from 36,431 to 36,671 (one more conditional in `NodeMatchers`, under 1%).
    // Measured again when a facet's chain became one of either polarity (`FacetChain`, D-103): steps 31,785 to 31,848, layers
    // 36,671 to 36,734, packs 129,940 over the control. No bound changed. Measured again when a package fixture could bring
    // matchers and facets (D-101): none of the three figures moved, so a node without such a fixture pays nothing for it.
    // Measured again when a hook's options became checked key by key (`CheckHookOptions`, D-104): the stress suite registers no
    // hook with options and its figures move by 4 to 20 (packs 129,956 over the control); a hook that passes options costs about 95.
    // Measured again when the world gained `ready` (D-106): steps and layers do not move (31,848 and 36,734), packs 131,264 over
    // the control with `ready` left out of `AnchorNeed` (142,964 with it in). No bound changed.
    expect(large.instantiations - small.instantiations).toBeLessThan(60_000);
    expect(large.instantiations - control.instantiations).toBeLessThan(200_000);
    // Doubling the steps of a suite that carries packs must not double its cost: the packs' share is fixed.
    expect(large.instantiations / small.instantiations).toBeLessThan(1.15);
    expect(large.instantiations / control.instantiations).toBeLessThan(1.4);
  }, 240_000);

  it("costs little where the root's client brings matchers and a facet, and steps use them (D-101)", () => {
    const small = measure(5, "0", "0", "1");
    const large = measure(10, "0", "0", "1");
    const control = measure(10);
    const packs = measure(10, "0", "1", "1");
    for (const result of [small, large, control, packs]) {
      expect(result.diagnostics).toEqual([]);
    }
    // Measured on TypeScript 5.9.3 when this was written: the same suite with a root client that brings four matchers (one narrows
    // the reply by its status) and a facet, and one step in ten reading them (30 steps), against the suite with a plain client:
    // large 615,876 and control 598,508, 17,368 more for the whole 300-step suite, and the 150 steps between small and large
    // 46,518 against 31,785 (the 30 steps that use what is brought are dearer than the 270 that do not). With the packs of the
    // previous test on top: 746,050 against 615,876 without them, 130,174 over (the plain suite measures 129,939, so the fixture
    // adds 235 to the anchored-pack check) and 1.211 times. If one of these fails, diff the types against the design's prototype:
    // the cost can only come from `NodeMatchers`, the two `ExtendSpec` slots or the `own` keys, and the plain-suite figures of the
    // other tests must not move. Measured again when a brought facet kept its definition, so that the node checks its need as it
    // does a declared one's (`FacetMethods`): on a machine whose compiler counted the plain suite 1,790 lower than above, the
    // figures were 17,490 over the control before and 17,412 after, the packs 130,175 over before and 130,168 after (1.212 times
    // both). The check costs nothing the stress suite can see: the one brought facet needs nothing, and a need is a comparison of
    // two small objects.
    expect(large.instantiations - control.instantiations).toBeLessThan(30_000);
    expect(large.instantiations - small.instantiations).toBeLessThan(80_000);
    expect(packs.instantiations - large.instantiations).toBeLessThan(200_000);
    expect(packs.instantiations / large.instantiations).toBeLessThan(1.4);
  }, 240_000);
});
