import { expect, test } from '@playwright/test';
import { openLobby } from './helpers';

test('игра с ботом: ход игрока, ответ бота и выход в меню', async ({ page }) => {
  await openLobby(page, 'Бот E2E');
  await page.getByRole('button', { name: 'Игра с ботом: лёгкая сложность' }).click();

  const botGame = page.getByRole('dialog', { name: /Игра с ботом — 🟢 Лёгкий/ });
  await expect(botGame).toBeVisible();
  await expect(botGame.getByText('Вы — 🔴 красные, Бот — ⚫ чёрные')).toBeVisible();

  const firstMove = page.getByRole('gridcell', { name: /доступный ход/ }).first();
  await expect(firstMove).toBeVisible();
  await firstMove.click();

  await expect(page.getByRole('gridcell', { name: /чёрный камень/ }).first()).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole('button', { name: 'Закрыть игру с ботом' }).click();
  const confirm = page.getByRole('dialog', { name: 'Выйти из игры с ботом?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Выйти', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Окийя' })).toBeVisible();
});

test('пазлы: практика и ежедневный пазл загружаются с сервера, режим переключается', async ({
  page,
}) => {
  await openLobby(page, 'Пазл E2E');
  await page.getByRole('button', { name: 'Открыть' }).click();

  const list = page.getByRole('dialog', { name: '🎯 Пазлы' });
  await expect(list).toBeVisible();

  await list.getByRole('button', { name: /Выиграй за 1 ход/ }).click();
  const practice = page.getByRole('dialog', { name: /Выиграй за 1 ход/ });
  await expect(practice).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Игровое поле 4 на 4' })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole('button', { name: /Сменить режим/ }).click();
  await expect(list).toBeVisible();

  await list.getByRole('button', { name: /Ежедневный пазл/ }).click();
  const daily = page.getByRole('dialog', { name: '📅 Ежедневный пазл' });
  await expect(daily).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Игровое поле 4 на 4' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(daily.getByText(/Серия:/)).toBeVisible();

  await page.getByRole('button', { name: 'Закрыть пазл' }).click();
  await expect(page.getByRole('heading', { name: 'Окийя' })).toBeVisible();
});
