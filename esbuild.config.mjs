import esbuild from 'esbuild';

const production = process.argv[2] === 'production';
await esbuild.build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', '@codemirror/state', '@codemirror/view', '@codemirror/*'],
  format: 'cjs',
  target: 'es2020',
  sourcemap: production ? false : 'inline',
  outfile: 'main.js',
  logLevel: 'info',
});

const { readFile, writeFile } = await import('node:fs/promises');
const styles = await Promise.all(['src/styles.css', 'src/reading.css'].map(path => readFile(path, 'utf8')));
await writeFile('styles.css', styles.join('\n'));
