import type { Dict } from '../i18n';
import type { Field } from './contact';

export type ContactCode =
  | 'not_configured'
  | 'bad_request'
  | 'too_large'
  | 'origin'
  | 'rate_limited'
  | 'rejected'
  | 'token'
  | 'too_fast'
  | 'expired'
  | 'replayed'
  | 'invalid'
  | 'provider';

interface Messages {
  success: string;
  errors: Record<ContactCode, string>;
  fields: Record<Field, { required: string; invalid: string; tooLong: (max: number) => string }>;
}

export const contactMessages: Dict<Messages> = {
  bg: {
    success: 'Съобщението е изпратено. Ще ви отговорим на посочения имейл.',
    errors: {
      not_configured:
        'Изпращането още не е настроено на този сайт, затова съобщението не е изпратено.',
      bad_request: 'Съобщението не е изпратено, защото формата не беше прочетена. Презаредете страницата и опитайте отново.',
      too_large: 'Съобщението е твърде дълго и не е изпратено. Съкратете го и опитайте отново.',
      origin: 'Съобщението не е изпратено. Отворете страницата директно в браузъра и опитайте отново.',
      rate_limited: 'Има твърде много опити от вашата мрежа. Изчакайте десет минути и опитайте отново.',
      rejected: 'Съобщението не е изпратено, защото изглежда попълнено автоматично. Презаредете страницата и опитайте отново.',
      token: 'Съобщението не е изпратено. Презаредете страницата и опитайте отново.',
      too_fast: 'Съобщението не е изпратено. Изчакайте няколко секунди и натиснете бутона пак.',
      expired: 'Страницата е отворена твърде отдавна. Натиснете бутона още веднъж.',
      replayed: 'Това съобщение вече е изпратено. За ново съобщение презаредете страницата.',
      invalid: 'Съобщението не е изпратено. Проверете отбелязаните полета.',
      provider: 'Съобщението не е изпратено, защото пощенската услуга не отговори. Текстът ви е запазен във формата, опитайте отново след малко.',
    },
    fields: {
      name: {
        required: 'Напишете името си.',
        invalid: 'Името съдържа непозволени знаци.',
        tooLong: (n) => `Името може да е до ${n} знака.`,
      },
      hall: {
        required: 'Напишете за коя зала или организация става дума.',
        invalid: 'Полето съдържа непозволени знаци.',
        tooLong: (n) => `Полето може да е до ${n} знака.`,
      },
      email: {
        required: 'Напишете имейл, на който да ви отговорим.',
        invalid: 'Проверете имейла. Очакваме адрес като ime@example.com.',
        tooLong: (n) => `Имейлът може да е до ${n} знака.`,
      },
      message: {
        required: 'Напишете съобщение.',
        invalid: 'Съобщението съдържа непозволени знаци.',
        tooLong: (n) => `Съобщението може да е до ${n} знака.`,
      },
    },
  },
  en: {
    success: 'Your message has been sent. We will reply to the email address you gave.',
    errors: {
      not_configured: 'Sending is not set up on this site yet, so your message was not sent.',
      bad_request: 'Your message was not sent because the form could not be read. Reload the page and try again.',
      too_large: 'Your message is too long and was not sent. Shorten it and try again.',
      origin: 'Your message was not sent. Open the page directly in your browser and try again.',
      rate_limited: 'There have been too many attempts from your network. Wait ten minutes and try again.',
      rejected: 'Your message was not sent because the form looks filled in automatically. Reload the page and try again.',
      token: 'Your message was not sent. Reload the page and try again.',
      too_fast: 'Your message was not sent. Wait a few seconds and press the button again.',
      expired: 'This page has been open for too long. Press the button once more.',
      replayed: 'This message has already been sent. Reload the page to write a new one.',
      invalid: 'Your message was not sent. Check the marked fields.',
      provider: 'Your message was not sent because the mail service did not respond. Your text is still in the form, so try again shortly.',
    },
    fields: {
      name: {
        required: 'Enter your name.',
        invalid: 'The name contains characters that are not allowed.',
        tooLong: (n) => `The name can be up to ${n} characters.`,
      },
      hall: {
        required: 'Enter the venue or organisation this is about.',
        invalid: 'This field contains characters that are not allowed.',
        tooLong: (n) => `This field can be up to ${n} characters.`,
      },
      email: {
        required: 'Enter an email address we can reply to.',
        invalid: 'Check the email address. It should look like name@example.com.',
        tooLong: (n) => `The email address can be up to ${n} characters.`,
      },
      message: {
        required: 'Enter a message.',
        invalid: 'The message contains characters that are not allowed.',
        tooLong: (n) => `The message can be up to ${n} characters.`,
      },
    },
  },
};
