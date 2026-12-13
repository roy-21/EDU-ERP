import { Router } from "express";

// The addresses this server really answers, read from Express itself, so the list cannot go stale.
export type Address = { method: string; path: string };
let addresses: Address[] = [];

const collect = (router: any): Address[] =>
  (router.stack || []).flatMap((layer: any) => {
    if (layer.route) {
      const paths: unknown[] = [layer.route.path].flat();
      return Object.keys(layer.route.methods).flatMap((method) => paths.map((path) => ({ method: method.toUpperCase(), path: String(path) })));
    }
    return layer.handle?.stack ? collect(layer.handle) : [];
  });

export const rememberRoutes = (router: Router) => {
  addresses = [...new Map(collect(router).map((item) => [`${item.method} ${item.path}`, item])).values()];
};
export const allAddresses = () => addresses;
