import type { Dict } from './index';

interface Step {
  title: string;
  text: string;
  state: 'joint' | 'ready' | 'ahead';
}

export interface SiteText {
  title: string;
  description: string;
  skip: string;
  navLabel: string;
  nav: { why: string; how: string; halls: string; faq: string; contact: string };
  /** Езикът, към който води връзката, назован на самия него. */
  otherLang: string;
  hero: { h1: string; lead: string; cta: string; full: string; pickerLabel: string };
  hall: { title: string; lead: string; points: [string, string][]; caption: (name: string) => string };
  organiser: {
    title: string;
    lead: string;
    points: [string, string][];
    plan: (name: string) => string;
    /** Стои над чертежа с цените. */
    sample: [label: string, text: string];
    caption: (event: string, seats: string, approximate: boolean) => string;
    category: string;
    price: string;
    seats: (approximate: boolean) => string;
    closed: string;
  };
  spectator: {
    title: string;
    lead: string;
    points: [string, string][];
    plan: string;
    kinds: Record<'near' | 'side' | 'far', string>;
    seat: (sector: string, row: number, seat: number) => string;
    distance: string;
    angle: string;
    height: string;
    note: string;
  };
  how: { title: string; lead: string; steps: Step[]; states: Record<Step['state'], string> };
  needs: {
    title: string;
    lead: string;
    items: [string, string][];
    plan: string;
    sector: (id: string) => string;
    rows: (n: number) => string;
    pitch: (m: string) => string;
    rise: (m: string) => string;
  };
  halls: {
    title: string;
    lead: string;
    unofficial: string;
    fictional: string;
    facts: (event: string, sectors: number, seats: string, approximate: boolean, events: string[]) => string;
    open: (name: string) => string;
  };
  faq: { title: string; items: [string, string][] };
  contact: {
    title: string;
    lead: string;
    name: string;
    hall: string;
    email: string;
    message: string;
    messageHint: string;
    send: string;
    sending: string;
    privacy: string;
    offline: string;
    noscript: string;
    honeypot: string;
  };
  footer: { demo: string; note: string; top: string };
  venue: {
    title: (name: string) => string;
    description: (name: string) => string;
    h1: (name: string) => string;
    notice: (name: string) => string;
    fictional: (name: string) => string;
    lead: string;
    cta: string;
    gainsTitle: string;
    gains: [string, string][];
    confirmTitle: string;
    confirmLead: string;
    confirmFictional: string;
    approximateList: (count: number, total: number) => string;
    allApproximate: (total: number) => string;
    confirmItems: string[];
    message: (name: string) => string;
  };
  notFound: { title: string; text: string; home: string };
}

export const siteText: Dict<SiteText> = {
  bg: {
    title: '3D избор на място за зали и билетни системи',
    description:
      'Зрителят отваря залата в 3D, избира сектор и място и вижда сцената точно оттам, преди да купи билет. Работещо демо с примерни данни.',
    skip: 'Към съдържанието',
    navLabel: 'Раздели',
    nav: { why: 'Какво дава', how: 'Въвеждане', halls: 'Зали', faq: 'Въпроси', contact: 'Контакт' },
    otherLang: 'English',
    hero: {
      h1: 'Зрителят вижда сцената от мястото си, преди да купи билет',
      lead: 'Това е работещо демо. Изберете сектор, после място, и вижте гледката оттам.',
      cta: 'Пишете ни',
      full: 'Демото на цял екран',
      pickerLabel: 'Живо демо: избор на място в залата',
    },
    hall: {
      title: 'Един модел на залата за всяка подредба',
      lead: 'Залата се описва веднъж. Концертът, мачът и боксовата вечер са отделни настройки върху същите сектори.',
      points: [
        [
          'Новото събитие не иска нов чертеж',
          'Сменят се подредбата на терена, отворените сектори и цените. Трибуните, редовете и номерата остават същите.',
        ],
        [
          'Затвореният сектор се вижда като затворен',
          'Остава на мястото си в залата, но не може да се избере. Никой не се чуди къде е изчезнал.',
        ],
        [
          'Вашите цветове и вашето име',
          'Акцентите в интерфейса, светлината и екранът над сцената се задават за всяка зала поотделно.',
        ],
      ],
      caption: (name) => `${name}: трибуните са едни и същи, сменя се червеното. По-тъмните сектори са затворени за събитието.`,
    },
    organiser: {
      title: 'Цената стои до гледката, за която се плаща',
      lead: 'Организаторът определя категориите, а зрителят вижда какво получава във всяка от тях.',
      points: [
        [
          'Разликата между категориите се вижда',
          'Който се колебае между две цени, сяда на едното място, после на другото, и сравнява.',
        ],
        [
          'Страничните места се показват честно',
          'Ъгълът и разстоянието до сцената са написани преди избора, а не се откриват в залата.',
        ],
        [
          'Местата се предлагат едно до друго',
          'Зрителят казва колко билета иска и получава съседни свободни места в избрания сектор.',
        ],
      ],
      plan: (name) => `План на ${name} с цената във всеки отворен сектор`,
      sample: ['Демо с примерни данни.', 'Числата в секторите са примерни цени в евро.'],
      caption: (event, seats, approximate) =>
        `${event}, ${approximate ? 'около ' : ''}${seats} номерирани места в отворените сектори. Цените са примерни, в евро.${approximate ? ' Местата са по приблизителен модел, непотвърден от залата.' : ''}`,
      category: 'Категория',
      price: 'Цена',
      seats: (approximate) => (approximate ? 'Места, около' : 'Места'),
      closed: 'Затворен сектор',
    },
    spectator: {
      title: 'Преди да плати, зрителят е седнал на мястото си',
      lead: 'Камерата застава на височината на очите на седнал човек, точно на избрания ред и място.',
      points: [
        ['Вижда сцената, а не само цветно квадратче', 'Пред него са теренът, хората по предните редове и екраните, както биха изглеждали оттам.'],
        ['Може да се огледа', 'Плъзга с пръст, завърта поглед и проверява какво има встрани.'],
        ['Работи и без 3D', 'На устройство без WebGL и с екранен четец същият избор става от план и списък с местата.'],
      ],
      plan: 'План на залата с линиите от три места до сцената',
      kinds: { near: 'Близо', side: 'Встрани', far: 'Отсреща' },
      seat: (sector, row, seat) => `Сектор ${sector}, ред ${row}, място ${seat}`,
      distance: 'до сцената',
      angle: 'от оста',
      height: 'очи над терена',
      note: 'Стойностите се смятат от плана на залата. Толкова са точни, колкото е точен планът.',
    },
    how: {
      title: 'От плана на залата до вашия сайт',
      lead: 'Четири стъпки, всяка върху предишната. До всяка пише докъде сме стигнали.',
      states: { joint: 'Правим го заедно с вас', ready: 'Готово, има работеща версия', ahead: 'Предстои' },
      steps: [
        {
          title: 'План на залата',
          text: 'Изпращате чертеж и списък на секторите. Уточняваме редовете, номерацията и височините.',
          state: 'joint',
        },
        {
          title: 'Модел',
          text: 'Планът става един файл с данни. От него излизат 3D залата, планът и списъкът с места. Преглеждате го и казвате какво не е вярно.',
          state: 'ready',
        },
        {
          title: 'Връзка с билетната система',
          text: 'Мястото за нея е предвидено: заетостта идва през отделен интерфейс. Досега не сме свързали нито една билетна система и демото показва примерна заетост.',
          state: 'ahead',
        },
        {
          title: 'Вграждане в сайта',
          text: 'Изборът на място стои в iframe на вашата страница и ѝ изпраща избраните места с postMessage. Продажбата остава при вас.',
          state: 'ready',
        },
      ],
    },
    needs: {
      title: 'Какво ни трябва от залата',
      lead: 'Първите три неща стигат за първи модел. Останалите го правят верен.',
      items: [
        ['План с размери', 'PDF, DWG или ясна снимка на чертеж, на който поне една дължина е известна.'],
        ['Секторите', 'Име, брой редове, места на ред и посоката, в която растат номерата.'],
        ['Подредбите на терена', 'Къде стои сцената, къде са столовете и кои сектори се затварят.'],
        ['Височините', 'На първия ред и на издигането между редовете. От тях зависи какво се вижда над главите отпред.'],
        ['Снимки от няколко места', 'Сравняваме ги с гледката в модела. Не ги публикуваме.'],
        ['Човек, който познава залата', 'Преглежда модела, преди да се покаже на зрители.'],
      ],
      plan: 'Чертеж на залата с размерите, които описваме',
      sector: (id) => `Сектор ${id}`,
      rows: (n) => `${n} реда`,
      pitch: (m) => `място през ${m} м`,
      rise: (m) => `ред над ред ${m} м`,
    },
    halls: {
      title: 'Залите, които може да разгледате',
      lead: 'Демо с примерни данни: заетостта и цените са измислени.',
      unofficial: 'Неофициално демо. Залата не е участвала в него и не ползва продукта.',
      fictional: 'Измислена зала, направена да покаже друга форма и други цветове.',
      facts: (event, sectors, seats, approximate, events) => {
        const numbered = seats === '0' ? '' : ` и ${approximate ? 'около ' : ''}${seats} номерирани места`;
        const model = approximate ? ' по приблизителен модел, непотвърден от залата' : '';
        const others = events.length ? ` Други събития: ${events.join(', ').toLocaleLowerCase('bg')}.` : '';
        return `${event}: ${sectors} ${sectors === 1 ? 'сектор' : 'сектора'}${numbered}${model}.${others}`;
      },
      open: (name) => `Отворете ${name}`,
    },
    faq: {
      title: 'Въпроси, които си струва да зададете',
      items: [
        [
          'Коя зала ползва това?',
          'Засега никоя. Показваме работещо демо и търсим първата зала, с която да го доведем до истинска продажба.',
        ],
        [
          'С коя билетна система работи?',
          'С нито една засега. Заетостта минава през отделен интерфейс, който трябва да се напише за вашата система. За това ни трябва документацията на нейното API и достъп до тестова среда.',
        ],
        [
          'Може ли да се плати през него?',
          'Не. Зрителят избира места, а страницата ви получава кои са. Резервацията, плащането и билетът остават във вашата система.',
        ],
        [
          'Колко вярна е гледката?',
          'Мястото, разстоянието, ъгълът и височината идват от плана и са толкова точни, колкото е той. Публиката, светлините, екраните, сценичната конструкция, тонколоните и пултът са условни. Колони и парапети в самата зала още не влизат в модела.',
        ],
        [
          'Какво става на по-слаб телефон?',
          'Качеството на картината се намалява само, а без WebGL изборът минава на план и списък. На кои телефони върви гладко, се проверява на самите телефони, преди залата да го пусне.',
        ],
        [
          'Колко струва и колко време отнема?',
          'Зависи от броя на секторите, от подредбите и от билетната система. Няма да пишем число, преди да сме видели плана.',
        ],
      ],
    },
    contact: {
      title: 'Разкажете\u00a0ни за\u00a0залата',
      lead: 'Напишете какво се провежда в нея, с коя билетна система работите и имате ли план с размери.',
      name: 'Име',
      hall: 'Зала или организация',
      email: 'Имейл',
      message: 'Съобщение',
      messageHint: 'Не изпращайте пароли и данни за карти.',
      send: 'Изпратете съобщението',
      sending: 'Изпращаме…',
      privacy:
        'Името, залата, имейлът и съобщението стигат до нас по имейл, чрез услугата Resend, и служат само за да ви отговорим. Сайтът не ги пази в база данни.',
      offline: 'Съобщението не е изпратено. Проверете връзката си и опитайте отново. Текстът ви е още във формата.',
      noscript: 'Формата работи само с включен JavaScript. Включете го и презаредете страницата, за да ни пишете.',
      honeypot: 'Оставете това поле празно',
    },
    footer: {
      demo: 'Демо',
      note: '„Гледка“ е работно име. Показаните зали не са наши клиенти.',
      top: 'Към началото',
    },
    venue: {
      title: (name) => `${name}: предложение за разговор`,
      description: (name) => `Страница, подготвена за разговор с ${name}.`,
      h1: (name) => `Така би изглеждал изборът на място в ${name}`,
      notice: (name) =>
        `Подготвихме тази страница за разговор. Не е официална страница на ${name} и залата не ползва продукта.`,
      fictional: (name) =>
        `${name} не съществува. С нея показваме как изглежда страницата, която подготвяме за разговор с истинска зала.`,
      lead: 'Това, което работи в демото горе, но с вашите събития. Цените и заетостта в него са примерни.',
      cta: 'Отговорете ни',
      gainsTitle: 'Какво би получила залата',
      gains: [
        ['Избор на място с гледка', 'Във вашия сайт, на телефон и на компютър, с името и цветовете на залата.'],
        ['Всички подредби', 'Всяко събитие с отворените си сектори и цени, върху един и същ модел.'],
        ['План и списък за всеки', 'Същият избор без 3D, с клавиатура и с екранен четец.'],
        ['Избраните места при вас', 'Страницата ви ги получава и продава, както досега. Връзката с билетната система предстои да се направи.'],
      ],
      confirmTitle: 'Какво трябва да потвърдим с вас',
      confirmLead: 'Работили сме без вашите чертежи. Преди зрител да разчита на гледката, трябва да проверим:',
      confirmFictional: 'При истинска зала тук стои списъкът с нещата, които още не са потвърдени:',
      approximateList: (count, total) => `Размерите на ${count} от ${total} сектора, които сега са приблизителни`,
      allApproximate: (total) => `Размерите на всичките ${total} сектора, които сега са приблизителни`,
      confirmItems: [
        'Броя на редовете и местата и посоката на номерацията',
        'Мястото и размера на сцената при концерт',
        'Кои сектори се затварят при всяка подредба',
        'Височините на трибуните и на издигането между редовете',
      ],
      message: (name) => `Здравейте, пиша ви за ${name}. `,
    },
    notFound: {
      title: 'Няма такава страница',
      text: 'Адресът е сгрешен или страницата е преместена.',
      home: 'Към началната страница',
    },
  },
  en: {
    title: '3D seat selection for venues and ticketing systems',
    description:
      'Spectators open the venue in 3D, pick a sector and a seat, and see the stage from exactly there before buying a ticket. Working demo with sample data.',
    skip: 'Skip to content',
    navLabel: 'Sections',
    nav: { why: 'What it does', how: 'Setup', halls: 'Venues', faq: 'Questions', contact: 'Contact' },
    otherLang: 'Български',
    hero: {
      h1: 'Let people see the stage from their seat before they buy',
      lead: 'This is a working demo. Pick a sector, then a seat, and see the view from there.',
      cta: 'Write to us',
      full: 'Open the demo full screen',
      pickerLabel: 'Live demo: choosing a seat in the venue',
    },
    hall: {
      title: 'One model of the venue for every layout',
      lead: 'The venue is described once. The concert, the game and the fight night are separate settings on the same sectors.',
      points: [
        [
          'A new event does not need a new drawing',
          'The floor layout, the open sectors and the prices change. Stands, rows and numbers stay the same.',
        ],
        [
          'A closed sector looks closed',
          'It keeps its place in the venue but cannot be chosen, so nobody wonders where it went.',
        ],
        [
          'Your colours and your name',
          'Interface accents, lighting and the screen above the stage are set for each venue separately.',
        ],
      ],
      caption: (name) => `${name}: the stands stay the same, only the red part changes. Darker sectors are closed for the event.`,
    },
    organiser: {
      title: 'The price sits next to the view it pays for',
      lead: 'The organiser sets the categories, and the spectator sees what each one gives them.',
      points: [
        [
          'The difference between categories is visible',
          'Someone torn between two prices can sit in one seat, then the other, and compare.',
        ],
        [
          'Side seats are shown honestly',
          'The angle and distance to the stage are stated before the choice, not discovered in the venue.',
        ],
        [
          'Seats are offered side by side',
          'The spectator says how many tickets they want and gets adjacent free seats in the chosen sector.',
        ],
      ],
      plan: (name) => `Plan of ${name} with the price in every open sector`,
      sample: ['Demo with sample data.', 'The numbers in the sectors are sample prices in euros.'],
      caption: (event, seats, approximate) =>
        `${event}, ${approximate ? 'about ' : ''}${seats} numbered seats in the open sectors. Prices are samples, in euros.${approximate ? ' Seat counts come from an approximate model the venue has not confirmed.' : ''}`,
      category: 'Category',
      price: 'Price',
      seats: (approximate) => (approximate ? 'Seats, about' : 'Seats'),
      closed: 'Closed sector',
    },
    spectator: {
      title: 'Before paying, the spectator has already sat down',
      lead: 'The camera sits at the eye level of a seated person, at the exact row and seat they chose.',
      points: [
        ['They see the stage, not just a coloured square', 'The floor, the people in the rows ahead and the screens are laid out as they would be from there.'],
        ['They can look around', 'Drag to turn and check what is to the side.'],
        ['It works without 3D too', 'On a device without WebGL, or with a screen reader, the same choice is made from a plan and a list of seats.'],
      ],
      plan: 'Plan of the venue with lines from three seats to the stage',
      kinds: { near: 'Close', side: 'To the side', far: 'Facing' },
      seat: (sector, row, seat) => `Sector ${sector}, row ${row}, seat ${seat}`,
      distance: 'to the stage',
      angle: 'off centre',
      height: 'eyes above floor',
      note: 'The figures are calculated from the plan of the venue. They are as accurate as the plan is.',
    },
    how: {
      title: 'From the plan of the venue to your website',
      lead: 'Four steps, each built on the one before. Each says how far along we are.',
      states: { joint: 'We do this together', ready: 'Done, there is a working version', ahead: 'Still ahead' },
      steps: [
        {
          title: 'Plan of the venue',
          text: 'You send a drawing and a list of sectors. We settle the rows, the numbering and the heights.',
          state: 'joint',
        },
        {
          title: 'Model',
          text: 'The plan becomes a single data file. The 3D venue, the plan and the list of seats all come from it. You review it and tell us what is wrong.',
          state: 'ready',
        },
        {
          title: 'Link to the ticketing system',
          text: 'There is a place for it: availability comes through a separate interface. We have not connected any ticketing system yet, and the demo shows sample availability.',
          state: 'ahead',
        },
        {
          title: 'Embedding in the website',
          text: 'Seat selection sits in an iframe on your page and sends it the chosen seats with postMessage. The sale stays with you.',
          state: 'ready',
        },
      ],
    },
    needs: {
      title: 'What we need from the venue',
      lead: 'The first three are enough for a first model. The rest make it true.',
      items: [
        ['A plan with dimensions', 'A PDF, a DWG or a clear photo of a drawing on which at least one length is known.'],
        ['The sectors', 'Name, number of rows, seats per row and which way the numbers run.'],
        ['The floor layouts', 'Where the stage stands, where the chairs go and which sectors close.'],
        ['The heights', 'Of the first row and of the step between rows. They decide what is visible over the heads in front.'],
        ['Photos from a few seats', 'We compare them with the view in the model. We do not publish them.'],
        ['Someone who knows the venue', 'They review the model before any spectator sees it.'],
      ],
      plan: 'Drawing of the venue with the dimensions we describe',
      sector: (id) => `Sector ${id}`,
      rows: (n) => `${n} rows`,
      pitch: (m) => `a seat every ${m} m`,
      rise: (m) => `${m} m from row to row`,
    },
    halls: {
      title: 'Venues you can look around',
      lead: 'Demo with sample data: availability and prices are invented.',
      unofficial: 'Unofficial demo. The venue took no part in it and does not use the product.',
      fictional: 'An invented venue, made to show another shape and other colours.',
      facts: (event, sectors, seats, approximate, events) => {
        const numbered = seats === '0' ? '' : ` and ${approximate ? 'about ' : ''}${seats} numbered seats`;
        const model = approximate ? ' in an approximate model the venue has not confirmed' : '';
        const others = events.length ? ` Other events: ${events.join(', ').toLocaleLowerCase('en')}.` : '';
        return `${event}: ${sectors} ${sectors === 1 ? 'sector' : 'sectors'}${numbered}${model}.${others}`;
      },
      open: (name) => `Open ${name}`,
    },
    faq: {
      title: 'Questions worth asking',
      items: [
        [
          'Which venue uses this?',
          'None so far. We are showing a working demo and looking for the first venue to take it to a real sale with.',
        ],
        [
          'Which ticketing system does it work with?',
          'None so far. Availability goes through a separate interface that has to be written for your system. For that we need its API documentation and access to a test environment.',
        ],
        [
          'Can people pay through it?',
          'No. The spectator chooses seats and your page is told which ones. The reservation, the payment and the ticket stay in your system.',
        ],
        [
          'How true is the view?',
          'Position, distance, angle and height come from the plan and are as accurate as it is. The audience, lights, screens, stage rig, speakers and mixing desk are schematic. Columns and railings in the venue itself are not part of the model yet.',
        ],
        [
          'What happens on a weaker phone?',
          'Picture quality is lowered automatically, and without WebGL the choice switches to a plan and a list. Which phones it runs smoothly on has to be checked on the phones themselves before a venue launches it.',
        ],
        [
          'What does it cost and how long does it take?',
          'It depends on the number of sectors, the layouts and the ticketing system. We will not quote a number before we have seen the plan.',
        ],
      ],
    },
    contact: {
      title: 'Tell\u00a0us about the\u00a0venue',
      lead: 'Write what takes place there, which ticketing system you use and whether you have a plan with dimensions.',
      name: 'Name',
      hall: 'Venue or organisation',
      email: 'Email',
      message: 'Message',
      messageHint: 'Do not send passwords or card details.',
      send: 'Send the message',
      sending: 'Sending…',
      privacy:
        'Your name, venue, email and message reach us by email, through the Resend service, and are used only to reply to you. The site does not store them in a database.',
      offline: 'Your message was not sent. Check your connection and try again. Your text is still in the form.',
      noscript: 'The form only works with JavaScript on. Turn it on and reload the page to write to us.',
      honeypot: 'Leave this field empty',
    },
    footer: {
      demo: 'Demo',
      note: '“Gledka” is a working name. The venues shown are not our clients.',
      top: 'Back to top',
    },
    venue: {
      title: (name) => `${name}: prepared for a conversation`,
      description: (name) => `A page prepared for a conversation with ${name}.`,
      h1: (name) => `How choosing a seat at ${name} could look`,
      notice: (name) =>
        `We prepared this page for a conversation. It is not an official page of ${name}, and the venue does not use the product.`,
      fictional: (name) =>
        `${name} does not exist. We use it to show what a page prepared for a conversation with a real venue looks like.`,
      lead: 'What works in the demo above, but with your events. Prices and availability in it are samples.',
      cta: 'Reply to us',
      gainsTitle: 'What the venue would get',
      gains: [
        ['Seat selection with a view', 'On your website, on phones and computers, with the name and colours of the venue.'],
        ['Every layout', 'Each event with its open sectors and prices, on one and the same model.'],
        ['A plan and a list for everyone', 'The same choice without 3D, by keyboard and with a screen reader.'],
        ['The chosen seats, handed to you', 'Your page receives them and sells as it does now. The link to the ticketing system is still to be built.'],
      ],
      confirmTitle: 'What we need to confirm with you',
      confirmLead: 'We worked without your drawings. Before a spectator relies on the view, we need to check:',
      confirmFictional: 'For a real venue, this is the list of things that are not confirmed yet:',
      approximateList: (count, total) => `The dimensions of ${count} of the ${total} sectors, which are approximate for now`,
      allApproximate: (total) => `The dimensions of all ${total} sectors, which are approximate for now`,
      confirmItems: [
        'The number of rows and seats, and which way the numbers run',
        'The position and size of the stage for concerts',
        'Which sectors close for each layout',
        'The heights of the stands and of the step between rows',
      ],
      message: (name) => `Hello, I am writing about ${name}. `,
    },
    notFound: {
      title: 'There is no such page',
      text: 'The address is wrong or the page has moved.',
      home: 'Go to the home page',
    },
  },
};
