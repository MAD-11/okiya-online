import { expect, test } from '@playwright/test';
import { openLobby } from './helpers';

test('мультиплеер: создание комнаты, вход по коду, чат и ходы', async ({ browser }) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();

  try {
    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    await openLobby(hostPage, 'Хост E2E');
    await openLobby(guestPage, 'Гость E2E');

    await hostPage.getByRole('button', { name: 'Одна игра' }).click();
    const roomCode = hostPage.locator('header strong');
    await expect(roomCode).toHaveText(/^[A-Z0-9]{4}$/);
    const roomId = (await roomCode.textContent())!.trim();
    await expect(hostPage.getByText('Ожидание соперника…')).toBeVisible();

    await guestPage.getByRole('button', { name: /Войти по коду/ }).click();
    await guestPage.getByRole('textbox', { name: 'Код комнаты' }).fill(roomId);
    await guestPage.getByRole('button', { name: 'Войти', exact: true }).click();

    await expect(hostPage.getByText('Хост E2E vs Гость E2E')).toBeVisible();
    await expect(guestPage.getByText('Гость E2E vs Хост E2E')).toBeVisible();
    await expect(hostPage.getByText('☀️ Ваш ход', { exact: true })).toBeVisible();
    await expect(guestPage.getByText('🌙 Ход противника', { exact: true })).toBeVisible();

    const hostChat = hostPage.getByPlaceholder('Сообщение...');
    await hostChat.fill('Привет из E2E');
    await hostChat.press('Enter');
    await expect(guestPage.getByText('Привет из E2E')).toBeVisible();

    const guestChat = guestPage.getByPlaceholder('Сообщение...');
    await guestChat.fill('Ответ гостя');
    await guestChat.press('Enter');
    await expect(hostPage.getByText('Ответ гостя')).toBeVisible();

    await hostPage.getByRole('gridcell', { name: /доступный ход/ }).first().click();
    await expect(hostPage.getByText('🌙 Ход противника', { exact: true })).toBeVisible();
    await expect(guestPage.getByText('☀️ Ваш ход', { exact: true })).toBeVisible();

    await guestPage.getByRole('gridcell', { name: /доступный ход/ }).first().click();
    await expect(guestPage.getByText('🌙 Ход противника', { exact: true })).toBeVisible();
    await expect(hostPage.getByText('☀️ Ваш ход', { exact: true })).toBeVisible();
    await expect(hostPage.getByRole('gridcell', { name: /красный камень/ }).first()).toBeVisible();
    await expect(guestPage.getByRole('gridcell', { name: /чёрный камень/ }).first()).toBeVisible();
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
