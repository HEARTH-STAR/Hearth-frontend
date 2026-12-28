import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { openAccounts } from '../src/server/db/index.js';

const folder = mkdtempSync(join(tmpdir(), 'hearth-accounts-'));
const open = (name = 'accounts.sqlite') =>
  openAccounts(pathToFileURL(join(folder, 'data', name)).href);
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const user = () => `user_${randomUUID().slice(0, 12)}`;

it('keeps users, Dots and sign-ins on the disk when a new release opens it', async () => {
  const ada = user();
  const first = await open();
  await first.accounts.saveUser(ada, 'ada');
  await first.accounts.addDot('scout', 'Scout', ada);
  expect(await first.accounts.recordSignIn('sess_1', ada, new Date())).toBe(
    true,
  );
  // the new release starts while the old one still has the file open
  const second = await open();
  await first.accounts.renameDot('scout', 'Scout two');
  await first.close();
  expect(await second.accounts.dots(ada)).toEqual([
    { dotId: 'scout', dotName: 'Scout two', userId: ada },
  ]);
  expect(await second.accounts.owns(ada, 'scout')).toBe(true);
  expect(await second.accounts.recordSignIn('sess_1', ada, new Date())).toBe(
    false,
  );
  await second.close();
});
it('keeps the rules of the Postgres tables', async () => {
  const { accounts, close } = await open('rules.sqlite');
  const [ada, bob] = [user(), user()];
  await accounts.saveUser(ada, 'ada');
  await accounts.saveUser(ada, 'ada2');
  await expect(accounts.saveUser(bob, 'ada2')).rejects.toThrow();
  await expect(accounts.addDot('orphan', 'Orphan', bob)).rejects.toThrow();
  await expect(
    accounts.recordSignIn('sess_x', bob, new Date()),
  ).rejects.toThrow();
  await accounts.ensureUser(bob, async () => null);
  await accounts.addDot('a', 'A', ada);
  await accounts.addDot('b', 'B', bob);
  await accounts.deleteUser(ada);
  expect(await accounts.hasUser(ada)).toBe(false);
  expect(await accounts.ownerOf('a')).toBeUndefined();
  expect(await accounts.ownedDotIds(bob)).toEqual(new Set(['b']));
  await close();
});
