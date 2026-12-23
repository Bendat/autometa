import { Till } from "./till";

export interface OrderReply {
  readonly status: number;
  readonly body: { readonly bill: number };
}

/** The orders app as its callers see it: a request in, a reply out. The `component` kind goes through it. */
export class OrdersApi {
  private readonly till = new Till();

  post(line: { readonly drink: string; readonly quantity: number }): OrderReply {
    this.till.add(line.drink, line.quantity);
    return { status: 201, body: { bill: this.till.bill() } };
  }

  get(): OrderReply {
    return { status: 200, body: { bill: this.till.bill() } };
  }
}
