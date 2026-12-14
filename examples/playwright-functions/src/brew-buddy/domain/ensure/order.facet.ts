import { defineFacet, type FacetContext } from "@autometa/autometa";

import type { Order, OrderItem } from "../../../../../.api/src/types/domain.js";

import {
	formatOrderItemPreferenceLabel,
	getOrderItemPreference,
	normalizeOrderPreference,
} from "../../capabilities/orders/order-preferences";

export interface OrderAssertions {
	current(): Order;
	item(index?: number): OrderItem;
	milkIs(expected: string): void;
	sweetenerIs(expected: string): void;
}

/**
 * What the facet reads of the suite's world: the scenario's `order` slot. A slot nobody set is empty, and `has` asks
 * before reading, so a missing order fails with the facet's own message.
 */
export interface OrderNeed {
	readonly state: {
		has(key: "order"): boolean;
		readonly order: Order;
	};
}

/**
 * `ensure.order.milkIs("oat")`: domain assertions for the order the scenario recorded.
 *
 * Depends only on the scenario's `order` slot, so the capability services do not need it and steps call it on the
 * order a service has just refreshed.
 */
export const order = defineFacet(
	({ ensure, isNot, world }: FacetContext<OrderNeed>): OrderAssertions => {
		const requireOrder = (): Order =>
			ensure.always(world.state.has("order") ? world.state.order : undefined, {
				label: "No order has been recorded for the current scenario.",
			})
				.toBeDefined()
				.value as Order;

		const requireItem = (index = 0): OrderItem => {
			const recorded = requireOrder();
			const item = recorded.items[index];
			return ensure.always(item, {
				label: "Order does not contain any items to verify item preferences.",
			})
				.toBeDefined()
				.value as OrderItem;
		};

		return {
			current() {
				return requireOrder();
			},
			item(index) {
				return requireItem(index);
			},
			milkIs(expected) {
				const item = requireItem(0);
				const preference = getOrderItemPreference(item, "milk");
				ensure(preference.normalized, {
					label: formatOrderItemPreferenceLabel({
						kind: "milk",
						expected,
						actualRaw: preference.raw,
						actualNormalized: preference.normalized,
						isNot,
					}),
				}).toStrictEqual(normalizeOrderPreference(expected));
			},
			sweetenerIs(expected) {
				const item = requireItem(0);
				const preference = getOrderItemPreference(item, "sweetener");
				ensure(preference.normalized, {
					label: formatOrderItemPreferenceLabel({
						kind: "sweetener",
						expected,
						actualRaw: preference.raw,
						actualNormalized: preference.normalized,
						isNot,
					}),
				}).toStrictEqual(normalizeOrderPreference(expected));
			},
		};
	}
);
