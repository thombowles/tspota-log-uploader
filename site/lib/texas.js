// The shape of Texas and its counties, from the Census Bureau's boundary files
// (the us-atlas package). The map draws these itself, so it needs no map
// service, account or key.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { feature, mesh } from "topojson-client";

const TEXAS = "48";
const NEIGHBORS = ["05", "22", "35", "40"]; // Arkansas, Louisiana, New Mexico, Oklahoma

const read = (name) => JSON.parse(readFileSync(new URL(`../node_modules/us-atlas/${name}-10m.json`, import.meta.url), "utf8"));
// Three decimals is about 100 m, finer than the boundaries themselves.
const round = (value) => Array.isArray(value) ? value.map(round) : Math.round(value * 1000) / 1000;
const shape = ({ type, coordinates }) => ({ type, coordinates: round(coordinates) });

export function texasShapes() {
  const states = read("states");
  const counties = read("counties");
  const state = (id) => shape(feature(states, states.objects.states.geometries.find((s) => s.id === id)).geometry);
  const inTexas = (county) => String(county.id).startsWith(TEXAS);
  return {
    texas: state(TEXAS),
    neighbors: NEIGHBORS.map(state),
    counties: shape(mesh(counties, counties.objects.counties, (a, b) => a !== b && inTexas(a) && inTexas(b))),
  };
}

export function writeTexas(output) {
  mkdirSync(join(output, "assets/map"), { recursive: true });
  writeFileSync(join(output, "assets/map/texas.json"), JSON.stringify(texasShapes()));
}
