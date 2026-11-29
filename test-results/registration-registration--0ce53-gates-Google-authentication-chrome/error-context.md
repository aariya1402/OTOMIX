# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: registration.spec.ts >> registration consent gates Google authentication
- Location: e2e\registration.spec.ts:3:1

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: locator.click: Test timeout of 30000ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Register' })

```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e4]: "[plugin:vite:import-analysis] Failed to resolve import \"../packages/ui/src/auth/AuthScreen\" from \"e2e/main.tsx\". Does the file exist?"
  - generic [ref=e5]: C:/Oto Dj - Oto Mix/Oto Mix/e2e/main.tsx:2:27
  - generic [ref=e6]: "1 | import { jsxDEV } from \"react/jsx-dev-runtime\"; 2 | import { createRoot } from \"react-dom/client\"; 3 | import { AuthScreen } from \"../packages/ui/src/auth/AuthScreen\"; | ^ 4 | import { JourneyHarness } from \"./journey-harness\"; 5 | function App() {"
  - generic [ref=e7]: at TransformPluginContext._formatLog (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:42846:41) at TransformPluginContext.error (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:42843:16) at normalizeUrl (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:40820:23) at process.processTicksAndRejections (node:internal/process/task_queues:104:5) at async file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:40939:37 at async Promise.all (index 2) at async TransformPluginContext.transform (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:40866:7) at async EnvironmentPluginContainer.transform (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:42641:18) at async loadAndTransform (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:36053:27) at async viteTransformMiddleware (file:///C:/Oto%20Dj%20-%20Oto%20Mix/Oto%20Mix/node_modules/.pnpm/vite@6.4.5_@types+node@20.19.43_tsx@4.23.15_yaml@2.9.1/node_modules/vite/dist/node/chunks/dep-CkSfqg8D.js:37550:24
  - generic [ref=e8]:
    - text: Click outside, press Esc key, or fix the code to dismiss.You can also disable this overlay by setting
    - code [ref=e9]: server.hmr.overlay
    - text: to
    - code [ref=e10]: "false"
    - text: in
    - code [ref=e11]: vite.config.ts
    - text: .
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | 
  3  | test('registration consent gates Google authentication', async ({ page }) => {
  4  |   let observedTermsVersion: string | null = null;
  5  |   await page.route(/\/auth\/google\/start\?/, async (route) => {
  6  |     const url = new URL(route.request().url());
  7  |     observedTermsVersion = url.searchParams.get('terms_version');
  8  |     await route.fulfill({ status: 200, contentType: 'text/html', body: 'OAuth start intercepted' });
  9  |   });
  10 | 
  11 |   await page.goto('/register');
> 12 |   await page.getByRole('button', { name: 'Register' }).click();
     |                                                        ^ Error: locator.click: Test timeout of 30000ms exceeded.
  13 |   await expect(page.getByRole('heading', { name: 'Create your OTOMIX account' })).toBeVisible();
  14 |   await page.getByRole('tab', { name: 'Google' }).click();
  15 | 
  16 |   await page.getByRole('button', { name: 'Continue with Google' }).click();
  17 |   await expect(page.getByRole('alert')).toContainText('accept terms v1.0');
  18 |   await expect(page).toHaveURL(/\/register$/);
  19 | 
  20 |   await page.getByRole('checkbox').check();
  21 |   await page.getByRole('button', { name: 'Continue with Google' }).click();
  22 |   await expect(page).toHaveURL(/\/auth\/google\/start\?terms_version=v1\.0$/);
  23 |   await expect(page.getByText('OAuth start intercepted')).toBeVisible();
  24 |   expect(observedTermsVersion).toBe('v1.0');
  25 | });
  26 | 
```