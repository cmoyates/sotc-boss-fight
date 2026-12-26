import { describe, expect, test } from 'bun:test';
import { MusicDirector, type BarPlan, type MusicCommand, type MusicInput } from '../../src/audio/musicDirector';
import { STEM_IDS } from '../../src/audio/manifest';

const BAR = 240 / 66;

function seeded(seed = 11) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}

class Session {
  readonly input: MusicInput = {
    dt: 1 / 30, stage: 'indifference', awareness: 0, distress: 0, danger: 0, onCreature: false, height: 0, creatureDistance: 300,
    drawn: { knee: false, shoulder: false, crown: false },
  };
  readonly plans: BarPlan[] = [];
  readonly commands: MusicCommand[] = [];
  readonly director: MusicDirector;
  private clock = 0;
  constructor(stems: ConstructorParameters<typeof MusicDirector>[0] = []) { this.director = new MusicDirector(stems, seeded()); }

  run(bars: number, change: Partial<MusicInput> = {}): BarPlan[] {
    Object.assign(this.input, change);
    const from = this.plans.length;
    while (this.plans.length < from + bars) {
      this.director.update(this.input);
      this.commands.push(...this.director.commands.splice(0));
      if ((this.clock += this.input.dt) >= BAR) {
        this.clock -= BAR;
        this.plans.push(this.director.planBar());
      }
    }
    return this.plans.slice(from);
  }
  stingers() { return this.commands.flatMap((command) => (command.type === 'stinger' ? [command.id] : [])); }
}
const audible = (plan: BarPlan) => STEM_IDS.filter((id) => plan.layers[id] > 0);

describe('exploration', () => {
  test('is mostly wind, with rare single-voice fragments', () => {
    const plans = new Session().run(400);
    const sounding = plans.filter((plan) => audible(plan).length);
    expect(sounding.length).toBeGreaterThan(8);
    expect(sounding.length / plans.length).toBeLessThan(0.25);
    for (const plan of sounding) expect(audible(plan)).toHaveLength(1);
  });

  test('begins with at least a minute of silence', () => {
    for (const plan of new Session().run(24, { stage: 'arrival' })) expect(audible(plan)).toEqual([]);
  });
});

describe('sections', () => {
  test('danger brings the struggle at once, and it outlasts the danger', () => {
    const session = new Session();
    session.run(8, { onCreature: true, height: 20, creatureDistance: 10, awareness: 0.5 });
    expect(session.director.section).toBe('ascent');
    session.run(5, { danger: 1, distress: 0.8, awareness: 1 });
    expect(session.director.section).toBe('struggle');
    session.run(2, { danger: 0.1, distress: 0.4 });
    expect(session.director.section).toBe('struggle');
    session.run(25);
    expect(session.director.section).toBe('ascent');
  });

  test('awareness hovering at a threshold does not flicker', () => {
    const session = new Session();
    let changes = 0, before = session.director.section;
    for (let i = 0; i < 60; i++) {
      session.run(1, { creatureDistance: 60, awareness: i % 2 ? 0.5 : 0.4 });
      if (session.director.section !== before) changes++;
      before = session.director.section;
    }
    expect(changes).toBeLessThanOrEqual(2);
  });

  test('high on the body is the summit', () => {
    const session = new Session();
    session.run(12, { onCreature: true, height: 58, creatureDistance: 12, awareness: 0.3 });
    expect(session.director.section).toBe('summit');
    expect(session.stingers().filter((id) => id === 'heightReached')).toHaveLength(2);
  });

  test('unbroken music is followed by a planned silence', () => {
    const session = new Session();
    const plans = session.run(130, { onCreature: true, height: 20, creatureDistance: 10, awareness: 0.3 });
    let longestQuiet = 0, longestMusic = 0, quiet = 0, music = 0;
    for (const plan of plans) {
      if (audible(plan).length) { music++; quiet = 0; } else { quiet++; music = 0; }
      longestQuiet = Math.max(longestQuiet, quiet);
      longestMusic = Math.max(longestMusic, music);
    }
    expect(longestMusic).toBeLessThanOrEqual(65);
    expect(longestQuiet).toBeGreaterThanOrEqual(12);
  });
});

describe('events', () => {
  test('first notice subtracts everything, once', () => {
    const session = new Session();
    session.run(10, { creatureDistance: 40, awareness: 0.6 });
    session.director.notify('firstNotice');
    expect(session.director.commands[0]).toMatchObject({ type: 'cut' });
    for (const plan of session.run(2)) expect(audible(plan)).toEqual([]);
    session.director.notify('firstNotice');
    expect(session.director.commands).toHaveLength(0);
  });

  test('each stay gets its own, poorer stinger, whether the view changes before or after the event', () => {
    const session = new Session();
    session.run(4);
    session.director.notify('stayDrawn'); // event first
    session.run(10, { drawn: { knee: true, shoulder: false, crown: false } });
    session.run(10, { drawn: { knee: true, shoulder: true, crown: false } }); // view first
    session.director.notify('stayDrawn');
    session.run(10);
    session.director.notify('stayDrawn');
    session.run(10, { drawn: { knee: true, shoulder: true, crown: true } });
    expect(session.stingers().filter((id) => id.startsWith('stay'))).toEqual(['stayDrawn1', 'stayDrawn2', 'stayDrawn3']);
  });

  test('a removed voice never sounds again, also in fragments', () => {
    const session = new Session([{ id: 'drums', removedBy: 'knee' }, { id: 'viol', removedBy: 'shoulder' }, { id: 'choir' }]);
    const plans = [
      ...session.run(200, { drawn: { knee: true, shoulder: true, crown: false } }),
      ...session.run(80, { onCreature: true, height: 55, creatureDistance: 10, danger: 1, distress: 1, awareness: 1 }),
    ];
    for (const plan of plans) {
      expect(plan.layers.drums).toBe(0);
      expect(plan.layers.viol).toBe(0);
    }
    expect(plans.some((plan) => plan.layers.choir > 0)).toBe(true);
  });

  test('near misses do not repeat like a machine', () => {
    const session = new Session();
    session.run(1);
    for (let i = 0; i < 5; i++) {
      session.director.notify('nearMiss');
      session.run(1);
    }
    expect(session.stingers().filter((id) => id === 'nearMiss')).toHaveLength(1);
  });
});

describe('the end', () => {
  test('silence is immediate and complete, then only the sky', () => {
    const session = new Session();
    session.run(12, { onCreature: true, height: 30, creatureDistance: 10, danger: 1, distress: 1 });
    session.commands.length = 0;
    const plans = session.run(5, { stage: 'silence' }); // 18 s
    expect(session.commands).toEqual([{ type: 'cut', fade: 0.9 }]);
    session.director.notify('nearMiss');
    session.director.notify('stayDrawn');
    plans.push(...session.run(3)); // 29 s
    expect(session.stingers()).toEqual([]);
    plans.push(...session.run(5)); // The eye has finished opening.
    expect(session.stingers()).toEqual([]);
    plans.push(...session.run(1, { stage: 'choice' }));
    expect(session.stingers()).toEqual(['skyTone']);
    for (const plan of plans) expect(audible(plan)).toEqual([]);
  });

  test.each(['remain', 'leave'] as const)('%s leaves the sky behind', (ending) => {
    const session = new Session();
    session.run(1, { stage: 'silence' });
    session.run(2, { stage: 'choice' });
    session.run(20, { stage: ending });
    expect(session.stingers()).toEqual(['skyTone', ending]);
    expect(session.commands.at(-2)).toMatchObject({ type: 'cut' });
    expect(session.plans.every((plan) => !audible(plan).length)).toBe(true);
  });

  test('the title fades an unfinished remain cue but lets leave play to the end', () => {
    for (const stage of ['leave', 'remain'] as const) {
      const session = new Session();
      session.run(1, { stage });
      session.director.notify('title');
      expect(session.director.commands).toEqual(stage === 'remain' ? [{ type: 'cut', fade: 7 }] : []);
    }
  });

  test('stopping the ringing brings the sky back, and ringing again brings the song back', () => {
    const session = new Session();
    session.run(1, { stage: 'silence' });
    session.run(2, { stage: 'choice' });
    session.run(5, { stage: 'remain' });
    session.commands.length = 0;
    session.run(2, { stage: 'choice' });
    expect(session.commands.map(({ type }) => type)).toEqual(['cut', 'stinger']);
    session.run(2, { stage: 'remain' });
    expect(session.stingers()).toEqual(['skyTone', 'remain']);
  });

  test('the last stay is heard out before the lullaby, although surrender begins in the same frame', () => {
    const session = new Session();
    session.run(1);
    session.director.notify('stayDrawn');
    session.run(6, { drawn: { knee: true, shoulder: false, crown: false } });
    session.director.notify('stayDrawn');
    session.run(6, { drawn: { knee: true, shoulder: true, crown: false } });
    session.commands.length = 0;
    session.director.notify('stayDrawn');
    session.run(8, { stage: 'surrender', drawn: { knee: true, shoulder: true, crown: true } });
    expect(session.stingers()).toEqual(['stayDrawn3', 'surrender']);
    expect(session.commands.filter(({ type }) => type === 'cut')).toHaveLength(1);
  });

  test('surrender plays the lullaby and no stems', () => {
    const session = new Session();
    const plans = session.run(20, { stage: 'surrender' });
    expect(session.stingers()).toEqual(['surrender']);
    expect(plans.every((plan) => !audible(plan).length)).toBe(true);
  });
});
