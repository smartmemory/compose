// Disposable stand-ins for spend_attr (`series`) and api_credit (`status`). Every closed hour of the window
// is printed with 1 + its index dollars and two calls, except 03:00, which the tool has nothing for.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { save } from './v21-monitor-paths-ops.js';

export function spendTools(sb) {
  const dir = join(sb.work, 'spend');
  mkdirSync(dir, { recursive: true });
  save(join(dir, 'spend_attr.py'), [
    'import datetime as d, json, sys',
    'a = sys.argv',
    'start, end = (d.datetime.fromisoformat(a[a.index(k) + 1]) for k in ("--from", "--to"))',
    'rows, t = [], start',
    'while t < end:',
    '    usd = 1.0 + t.hour',
    '    if t.hour != 3:',
    '        rows.append({"start": t.isoformat(), "usd": usd, "calls": 2, "by_session": {"lane-a": usd - 0.25, "lane-b": 0.25}, "by_engine": {"fixture-opus": usd}})',
    '    t += d.timedelta(hours=1)',
    'print(json.dumps({"buckets": rows}))',
    '',
  ].join('\n'));
  save(join(dir, 'api_credit.py'), 'import json\nprint(json.dumps({"balance_usd": 42.5, "hold": False, "reserve_usd": 5, "as_of": None}))\n');
  return { env: { COMPOSE_SPEND_ATTR: join(dir, 'spend_attr.py'), COMPOSE_API_CREDIT: join(dir, 'api_credit.py') } };
}
