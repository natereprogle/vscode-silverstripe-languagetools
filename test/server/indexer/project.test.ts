/**
 * project.test.ts
 *
 * Runs the index over a temporary copy of the fixture site while files change.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { Project } from '../../../src/server/features/indexer/project';
import type { IndexerSettings } from '../../../src/server/settings';

const FIXTURE = path.join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'site');
const SETTINGS: IndexerSettings = { enabled: true, includeVendor: false, exclude: [], includeFolders: [], locale: 'en' };

describe('Project', () => {
  let site: string;
  let updates: number;
  let project: Project;

  beforeEach(async () => {
    site = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-project-')));
    fs.cpSync(FIXTURE, site, { recursive: true });
    updates = 0;
    project = new Project(() => (updates += 1));
    await project.configure([site], SETTINGS);
  });

  afterEach(() => fs.rmSync(site, { recursive: true, force: true }));

  /**
   * Full path of a file in the site.
   *
   * @param {string} file - Path below the site.
   * @returns {string} The path.
   */
  const at = (file: string): string => path.join(site, file);
  /**
   * Writes a file and reports it as changed.
   *
   * @param {string} file - Path below the site.
   * @param {string} text - Its contents.
   * @returns {Promise<void>} Resolves once the index has it.
   */
  const write = (file: string, text: string): Promise<void> => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text);
    return project.filesChanged([{ filePath: at(file), deleted: false }]);
  };
  /**
   * Deletes a file and reports it as deleted.
   *
   * @param {string} file - Path below the site.
   * @returns {Promise<void>} Resolves once the index is up to date.
   */
  const remove = (file: string): Promise<void> => {
    fs.rmSync(at(file));
    return project.filesChanged([{ filePath: at(file), deleted: true }]);
  };
  /**
   * Whether a PHP file is indexed.
   *
   * @param {string} file - Path below the site.
   * @returns {boolean} True if it is.
   */
  const hasPhp = (file: string): boolean => project.php.hasFile(at(file));
  /**
   * Whether a template is indexed.
   *
   * @param {string} file - Path below the site.
   * @returns {boolean} True if it is.
   */
  const hasTemplate = (file: string): boolean => project.templates.get(at(file)) !== undefined;

  it('adds, updates and removes PHP and templates', async () => {
    await write('app/src/New.php', '<?php class NewThing {}');
    await write('app/templates/New.ss', '<p></p>');
    assert.ok(hasPhp('app/src/New.php') && hasTemplate('app/templates/New.ss'));
    await remove('app/src/New.php');
    await remove('app/templates/New.ss');
    assert.ok(!hasPhp('app/src/New.php') && !hasTemplate('app/templates/New.ss'));
    // The first build, two files added and two removed.
    assert.strictEqual(updates, 5);
  });

  it('ignores files a full build would not index', async () => {
    await write('node_modules/x/A.php', '<?php class A {}');
    await write('vendor/other/lib/B.php', '<?php class B {}');
    await write('app/notes/loose.ss', 'x');
    await project.filesChanged([{ filePath: path.join(os.tmpdir(), 'Outside.php'), deleted: false }]);
    assert.ok(!hasPhp('node_modules/x/A.php') && !hasPhp('vendor/other/lib/B.php'));
    assert.ok(!hasTemplate('app/notes/loose.ss'));
    // Only the first build.
    assert.strictEqual(updates, 1);
  });

  it('honours exclude, includeFolders and enabled', async () => {
    await project.configure([site], { ...SETTINGS, exclude: ['app/src/Model/**'] });
    assert.ok(hasPhp('app/src/Page.php') && !hasPhp('app/src/Model/Person.php'));

    await project.configure([site], { ...SETTINGS, includeFolders: ['/app/src/Model/'] });
    assert.ok(!hasPhp('app/src/Page.php') && hasPhp('app/src/Model/Person.php'));
    await write('app/src/Model/In.php', '<?php class In {}');
    await write('app/src/Out.php', '<?php class Out {}');
    assert.ok(hasPhp('app/src/Model/In.php') && !hasPhp('app/src/Out.php'));

    await project.configure([site], { ...SETTINGS, enabled: false });
    await write('app/src/Off.php', '<?php class Off {}');
    assert.strictEqual(project.php.size, 0);
    assert.ok(hasTemplate('app/templates/Page.ss'));
  });

  it('rebuilds only when the configuration changes', async () => {
    await project.configure([site], { ...SETTINGS });
    assert.strictEqual(updates, 1);
    await project.configure([], SETTINGS);
    assert.strictEqual(updates, 2);
    assert.strictEqual(project.templates.size, 0);
  });

  it('rebuilds after composer runs or many files change', async () => {
    // Written without telling the project, so only a rebuild can find it.
    fs.writeFileSync(at('app/src/Quiet.php'), '<?php class Quiet {}');
    await project.filesChanged([{ filePath: at('vendor/composer/installed.json'), deleted: false }]);
    assert.ok(hasPhp('app/src/Quiet.php'));

    fs.writeFileSync(at('app/src/Quiet2.php'), '<?php class Quiet2 {}');
    await project.filesChanged(
      // One more than the number of changes that leads to a rebuild.
      Array.from({ length: 201 }, (_, i) => ({ filePath: at(`app/x${i}.php`), deleted: true }))
    );
    assert.ok(hasPhp('app/src/Quiet2.php'));
  });

  it('applies a change that arrives during a rebuild', async () => {
    const rebuild = project.rebuild();
    const change = write('app/src/Late.php', '<?php class Late {}');
    await Promise.all([rebuild, change]);
    assert.ok(hasPhp('app/src/Late.php'));
  });
});
