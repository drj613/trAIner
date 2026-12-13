import { AXIS } from "./parse";
import type { Axis, AxisValue, Concept, PairRule, RegisteredExpression, Registry } from "./types";

/** In-memory indexes over one immutable registry release. */
export interface RegistryIndex {
	registry: Registry;
	concepts: Map<string, Concept>;
	axes: Map<string, { axis: Axis; position: number }>;
	values: Map<string, { axis: Axis; value: AxisValue; position: number }>;
	globalRules: PairRule[];
	registered: Map<string, RegisteredExpression>;
}

const cache = new WeakMap<Registry, RegistryIndex>();

export function indexRegistry(registry: Registry): RegistryIndex {
	const hit = cache.get(registry);
	if (hit) return hit;
	const axes = new Map<string, { axis: Axis; position: number }>();
	const values = new Map<string, { axis: Axis; value: AxisValue; position: number }>();
	const globalRules: PairRule[] = [];
	registry.axes.forEach((axis, position) => {
		axes.set(axis.axis, { axis, position });
		axis.values.forEach((value, vpos) => {
			const when = axis.axis + value.value;
			values.set(when, { axis, value, position: vpos });
			if (value.requires) globalRules.push({ when, requires: value.requires });
			if (value.excludes) globalRules.push({ when, excludes: value.excludes });
		});
	});
	const index: RegistryIndex = {
		registry,
		concepts: new Map(registry.concepts.filter((c) => c.tier !== "archived").map((c) => [c.code, c])),
		axes,
		values,
		globalRules,
		registered: new Map(registry.expressions.map((e) => [e.code, e])),
	};
	cache.set(registry, index);
	return index;
}

/** Global rules declared on axis values, then the base's own rules. */
export function rulesFor(index: RegistryIndex, base: Concept): PairRule[] {
	return index.globalRules.concat(base.pairRules ?? []);
}

/** A rule's `when` is a token, or a bare axis code meaning any value on that axis. */
export function ruleApplies(when: string, tokens: readonly string[]): string[] {
	return AXIS.test(when) ? tokens.filter((t) => t.startsWith(when)) : tokens.filter((t) => t === when);
}
