// Stand-ins for things that live in other packages or in the user's own code. Declarations only.
import type { EnvVar, FixtureDef } from '@autometa/suite-tree';

// @autometa/env: the e.* builders (env-module-aware 3.1)
export declare const e: {
  string(): EnvVar<string>;
  url(): EnvVar<string>;
  int(): EnvVar<number>;
  bool(): EnvVar<boolean>;
  enum<const T extends string>(values: readonly T[]): EnvVar<T>;
};

// @autometa/http: a client and the package fixture that provides it at the top of the world
export interface HttpClient {
  with(options: { baseUrl: string }): HttpClient;
  get(path: string): Promise<HttpResponse>;
  post(path: string, body?: unknown): Promise<HttpResponse>;
}
export interface HttpResponse { readonly status: number; readonly body: unknown }
export declare function httpClient(): FixtureDef<HttpClient, 'scenario', any, 'top'>;

// the user's own services and data
export declare class ContractRepairController {
  constructor(http: HttpClient, env: { readonly ADMIN_API_URL: string });
  create(input: { environment: string; batchSize: number }): Promise<CreateJobResponse>;
  waitUntilDone(jobId: string): Promise<ContractRepairJob>;
}
export type CreateJobResponse = { readonly status: 202; readonly data: { readonly jobId: string } } | { readonly status: 400; readonly data: { readonly error: string } };
export interface ContractRepairJob { readonly jobId: string; readonly state: 'done' | 'failed' }
export declare class Clock { now(): Date }
export declare class Db { query(sql: string): Promise<unknown[]> }
export declare function connect(url: string): Db;
export declare class CatalogueService { constructor(http: HttpClient); search(text: string): Promise<string[]> }
export interface AiJudge { judge(question: string): Promise<boolean> }
export interface SearchFacet { results(text: string): Promise<string[]> }
export declare const aiFacet: AiJudge;
export declare const searchFacet: SearchFacet;

// a shop's clients and repositories (fixture-siblings.md): what the layered fixtures build
export interface Order { readonly reference: string; readonly status: 'placed' | 'shipped' | 'cancelled'; readonly total: number }
export declare class OrdersClient {
  constructor(http: HttpClient);
  place(input: { sku: string; quantity: number }): Promise<Order>;
  find(reference: string): Promise<Order | undefined>;
}
export declare class OrdersRepo {
  constructor(db: Db);
  findByReference(reference: string): Promise<Order | undefined>;
  clear(): Promise<void>;
}
export declare class AuditClient {
  constructor(http: HttpClient);
  entries(reference: string): Promise<string[]>;
}
