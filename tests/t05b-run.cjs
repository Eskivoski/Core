"use strict";

const path = require("node:path");
const { serialize, deserialize } = require("node:v8");
const { loadCircuit } = require("../server/adapters/air-navigation/simulation.cjs");

const fixture = path.join(__dirname, "fixtures", "t05a");
const id = "local-exercise";
let { engine, format } = loadCircuit(fixture);
let room = { id, activeAt: 1, ...format.metadata, ...engine.create() };

function show(label) {
  const { round, active, aircraft, result } = engine.project(room, "luna");
  const scores = aircraft.map(unit => unit.id + " " + unit.score).join(" · ");
  const status = result ? (result.winner ? "Gana " + result.winner : "Empate") : "Turno de " + active;
  console.log(`${label} | Ronda ${round} | ${scores} | ${status}`);
}

function play(actor, action) {
  const unit = engine.project(room, actor).aircraft.find(entry => entry.id === actor);
  const { order } = unit.actions.find(option => option.enabled && option.order.action === action);
  engine.act(room, actor, order);
  show(actor + " " + action + (order.target ? " " + order.target : ""));
}

show("Inicio");
play("luna", "advance");
play("sol", "circle");
const bytes = serialize(room);
({ engine, format } = loadCircuit(fixture));
room = format.recover(deserialize(bytes), id);
show("Recuperación");
play("luna", "advance");
play("sol", "advance");
