// Tests serveur hors de Next : le marqueur « server-only » (qui refuse d'être chargé hors du serveur Next) devient un module vide.
import { registerHooks } from "node:module";
const empty = new URL("../../node_modules/server-only/empty.js", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "server-only" ? { url: empty, shortCircuit: true } : next(specifier, context)) });
