import { expect, test } from '@playwright/test';
import { openLobby } from './helpers';

test('онбординг проходится до конца и открывает лобби', async ({ page }) => {
  await page.goto('/');

  const step1 = page.getByRole('dialog', { name: 'Добро пожаловать в Окийю' });
  await expect(step1).toBeVisible();
  await step1.getByRole('button', { name: 'Далее →' }).click();

  const step2 = page.getByRole('dialog', { name: 'Ваша цель' });
  await expect(step2).toBeVisible();
  await step2.getByRole('button', { name: 'Далее →' }).click();

  const step3 = page.getByRole('dialog', { name: 'С чего начать?' });
  await expect(step3).toBeVisible();
  await step3.getByRole('button', { name: 'Начать 🎮' }).click();

  await expect(page.getByRole('heading', { name: 'Окийя' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('okiya_onboarded'))).toBe('true');
});

test('лобби: настройки сохраняются, правила, профиль и лидерборд открываются', async ({
  page,
}) => {
  await openLobby(page, 'Смоук E2E');
  await expect(page.getByText('Вы:')).toContainText('Смоук E2E');

  await page.getByRole('button', { name: /Настройки/ }).click();
  const settings = page.getByRole('dialog', { name: 'Настройки' });
  await expect(settings).toBeVisible();

  await settings.getByRole('button', { name: '☀️ Светлая' }).click();
  await expect(settings.getByRole('button', { name: '☀️ Светлая' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await settings.getByRole('button', { name: '🦊 Лиса' }).click();
  await expect(settings.getByRole('button', { name: '🦊 Лиса' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await settings.getByRole('button', { name: 'Закрыть' }).click();
  await expect(settings).toBeHidden();

  expect(await page.evaluate(() => localStorage.getItem('okiya_skin'))).toBe('fox');
  expect(await page.evaluate(() => localStorage.getItem('okiya_themeMode'))).toBe('light');

  await page.getByRole('button', { name: /Настройки/ }).click();
  const reopened = page.getByRole('dialog', { name: 'Настройки' });
  await expect(reopened.getByRole('button', { name: '🦊 Лиса' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await reopened.getByRole('button', { name: 'Закрыть' }).click();
  await expect(reopened).toBeHidden();

  await page.getByRole('button', { name: /Правила/ }).click();
  const rules = page.getByRole('dialog', { name: '📖 Правила игры' });
  await expect(rules).toBeVisible();
  await rules.getByRole('tab', { name: '🎲 Ходы' }).click();
  await expect(rules.getByRole('tab', { name: '🎲 Ходы' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await rules.getByRole('button', { name: 'Закрыть' }).click();
  await expect(rules).toBeHidden();

  await page.getByRole('button', { name: /Профиль/ }).click();
  const profile = page.getByRole('dialog', { name: 'Профиль игрока' });
  await expect(profile).toBeVisible();
  await expect(profile.getByText('Нет сыгранных игр')).toBeVisible();
  await profile.getByRole('button', { name: 'Закрыть' }).click();
  await expect(profile).toBeHidden();

  await page.getByRole('button', { name: /Лидеры/ }).click();
  const leaderboard = page.getByRole('dialog', { name: 'Таблица лидеров' });
  await expect(leaderboard).toBeVisible();
  await expect(
    leaderboard.getByRole('heading', { name: '🏆 Таблица лидеров' }),
  ).toBeVisible();
  await leaderboard.getByRole('tab', { name: 'Пазлы' }).click();
  await expect(leaderboard.getByRole('tab', { name: 'Пазлы' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await leaderboard.getByRole('button', { name: 'Закрыть' }).click();
  await expect(leaderboard).toBeHidden();
});
