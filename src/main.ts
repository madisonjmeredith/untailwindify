import { loadCompiler, loadDesignSystem } from './core/compile.ts';

const app = document.querySelector<HTMLDivElement>('#app');

async function smoke() {
  const ds = await loadDesignSystem();
  const compiler = await loadCompiler();

  return {
    themeSize: ds.theme.size,
    red500: ds.resolveThemeValue('--color-red-500'),
    arbitrary: ds.candidatesToCss(['w-[137px]'])[0],
    variant: ds.candidatesToCss(['md:hover:bg-red-500'])[0],
    stylesheetBytes: compiler.build(['flex', 'p-4']).length,
  };
}

smoke().then(
  (result) => {
    console.log('[untailwindify] engine ok', result);
    if (app) app.textContent = JSON.stringify(result, null, 2);
  },
  (error) => {
    console.error('[untailwindify] engine failed', error);
    if (app) app.textContent = `engine failed: ${error.message}`;
  },
);
