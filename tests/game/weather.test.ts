import { expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { keyLight, Weather, type WeatherInput } from '../../src/world/weather';

const at = (stage: WeatherInput['stage'], change: Partial<WeatherInput> = {}): WeatherInput => ({ stage, stageTime: 0, drawn: 0, distress: 0, eyeOpen: 0, ...change });
const run = (weather: Weather, input: WeatherInput, seconds: number) => { for (let i = 0; i < seconds * 120; i++) { input.stageTime += 1 / 120; weather.step(1 / 120, input); } return weather.state; };

test('the same story brings the same weather', () => {
  const play = () => { const weather = new Weather(); run(weather, at('arrival'), 20); run(weather, at('struggle', { drawn: 1, distress: 0.4 }), 60); return { ...run(weather, at('struggle', { drawn: 2, distress: 0.7 }), 45) }; };
  expect(play()).toEqual(play());
});
test('it gathers after the first stay and breaks after the second', () => {
  const weather = new Weather();
  expect(run(weather, at('arrival'), 60).cloud).toBe(0);
  expect(run(weather, at('struggle', { drawn: 1 }), 30).rain).toBeLessThan(0.02); expect(weather.state.cloud).toBeGreaterThan(0.4);
  expect(run(weather, at('struggle', { drawn: 2 }), 60).rain).toBeGreaterThan(0.4); expect(weather.state.wetness).toBeGreaterThan(0.9);
});
test('nothing jumps from one step to the next', () => {
  const weather = new Weather(), before = { ...weather.state };
  for (const input of [at('arrival'), at('struggle', { drawn: 1 }), at('struggle', { drawn: 2, distress: 1 }), at('surrender', { drawn: 3 }), at('silence', { drawn: 3 })])
    for (let i = 0; i < 120 * 40; i++) { input.stageTime += 1 / 120; weather.step(1 / 120, input); for (const key of Object.keys(before) as (keyof typeof before)[]) { expect(Math.abs(weather.state[key] - before[key])).toBeLessThan(0.004); before[key] = weather.state[key]; } }
});
test('in the silence the rain hangs, and comes down when the bell is struck', () => {
  const weather = new Weather(); weather.settle(at('silence', { drawn: 3 }));
  expect(run(weather, at('silence', { drawn: 3 }), 30).fall).toBe(0); expect(weather.state.rain).toBeGreaterThan(0.2);
  const wet = weather.state.wetness, suspended = weather.state.rain; run(weather, at('choice', { drawn: 3, eyeOpen: 1 }), 30); expect(weather.state.wetness).toBe(wet); expect(weather.state.rain).toBe(suspended);
  expect(run(weather, at('remain', { drawn: 3 }), 3).fall).toBe(1);
});
test('the last drops fall before the stone and its hollows dry out', () => {
  const weather = new Weather();
  weather.settle(at('surrender', { drawn: 3 }));
  const clearing = at('remain', { drawn: 3 });
  run(weather, clearing, 60);
  expect(weather.state.rain).toBeLessThan(0.01);
  expect(weather.state.wetness).toBeGreaterThan(0.7);
  run(weather, clearing, 300);
  expect(weather.state.wetness).toBe(0);
  expect(weather.state.puddles).toBe(0);
});
test('there is never light from the sun and the eye at once', () => {
  const weather = new Weather(), light = new Vector3(); let darkest = Infinity;
  for (let eyeOpen = 0; eyeOpen <= 1; eyeOpen += 0.01) { weather.step(1 / 120, at('silence', { drawn: 3, stageTime: 30, eyeOpen })); expect(weather.state.sun * weather.state.eye).toBe(0); darkest = Math.min(darkest, keyLight(weather.state, light).length()); }
  expect(darkest).toBeLessThan(0.05); expect(light.length()).toBeGreaterThan(3);
});
