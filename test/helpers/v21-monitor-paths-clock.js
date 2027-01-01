// A set clock for the disposable server: node loads this first (NODE_OPTIONS --import), so hour boundaries are
// chosen by the test and not by the time of the run. The clock starts at MP_CLOCK_AT (epoch ms) and keeps running.
const Real = Date;
const at = Number(process.env.MP_CLOCK_AT);

if (Number.isFinite(at)) {
  const offset = at - Real.now();
  const now = () => Real.now() + offset;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new Real(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  });
}
