import { expect, Page } from '@playwright/test';

export async function preparePage(page: Page, nick: string) {
  await page.addInitScript(({ nick }) => {
    localStorage.setItem('okiya_onboarded', 'true');
    localStorage.setItem('okiya_nick', nick);
  }, { nick });
}

export async function openLobby(page: Page, nick = 'E2E Player') {
  await preparePage(page, nick);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Окийя' })).toBeVisible();
}
