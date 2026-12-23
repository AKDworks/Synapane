/*
 * Стили для страницы «Изображения». Примеры нарисованы нейросетью GPT Image.
 * suffix — описание стиля по-английски: незаметно добавляется к описанию пользователя.
 */
import type { ImageShape } from './api';
import photo from './assets/styles/photo.webp';
import anime from './assets/styles/anime.webp';
import cartoon3d from './assets/styles/3d.webp';
import watercolor from './assets/styles/watercolor.webp';
import comic from './assets/styles/comic.webp';
import logo from './assets/styles/logo.webp';
import oil from './assets/styles/oil.webp';
import ukiyo from './assets/styles/ukiyo.webp';
import neon from './assets/styles/neon.webp';
import minimal from './assets/styles/minimal.webp';
import card from './assets/styles/card.webp';
import fantasy from './assets/styles/fantasy.webp';


export interface ImageStyle {
  id: string;
  name: string;
  /** Пример: квадратная плитка для сетки и таблетки. */
  image: string;
  shape: ImageShape;
  suffix: string;
  /** Основной — таблеткой под полем ввода; дополнительный — картинкой в сетке «Стили». */
  main?: boolean;
}

export const IMAGE_STYLES: ImageStyle[] = [
  { id: 'photo', main: true, name: 'Фото', image: photo, shape: 'portrait', suffix: 'a real photograph taken with a high-end camera. Soft natural light, lifelike slightly muted colors, natural skin and material textures, fine film grain. A candid, effortless shot with the eye of a skilled photographer.' },
  { id: 'anime', main: true, name: 'Аниме', image: anime, shape: 'portrait', suffix: 'a still from a modern feature-length anime film. Fine clean linework, soft two-tone cel shading, expressive faces. Richly detailed hand-painted background, sunlight and airy atmosphere, clean fresh colors.' },
  { id: '3d', main: true, name: '3D-мультфильм', image: cartoon3d, shape: 'square', suffix: 'a still from a modern feature-length 3D animated film. Rounded appealing shapes, lively expressions, tactile materials such as fur, fabric and wood. Warm soft lighting, cozy harmonious palette, slightly blurred background.' },
  { id: 'watercolor', main: true, name: 'Акварель', image: watercolor, shape: 'landscape', suffix: 'an authentic watercolor painting on cold-pressed cotton paper. Transparent layers of paint, soft bleeding edges, a few precise brushstrokes on the main subject. Plenty of untouched white paper, delicate clean colors.' },
  { id: 'comic', main: true, name: 'Комикс', image: comic, shape: 'portrait', suffix: 'an illustration from a modern graphic novel. Confident ink linework of varying thickness, large solid black shadows, a striking camera angle. Only a few muted colors with one bright accent, subtle halftone print texture.' },
  { id: 'logo', main: true, name: 'Логотип', image: logo, shape: 'square', suffix: 'a single simple memorable logo mark, flat vector design. Precise geometric shapes, crisp edges, clever use of negative space, two or three solid colors. Centered on a plain solid background, instantly recognizable even at a small size.' },
  { id: 'oil', name: 'Масло', image: oil, shape: 'square', suffix: 'an oil painting on canvas. Visible thick strokes of brush and palette knife, soft side light, edges dissolving into the background in places. A restrained, refined palette with subtle tonal transitions.' },
  { id: 'ukiyo', name: 'Японская гравюра', image: ukiyo, shape: 'landscape', suffix: 'an antique Japanese ukiyo-e woodblock print. Flowing carved outlines, flat areas of color with a soft bokashi gradation in the sky, visible washi paper fibers. Indigo, sand and a touch of vermilion. Calm composition, full-bleed artwork reaching every edge of the sheet.' },
  { id: 'neon', name: 'Неон', image: neon, shape: 'landscape', suffix: 'a painted cyberpunk illustration with visible digital brushstrokes. Night, deep blue shadows, the soft glow of pink and turquoise neon signs, light haze. Matte, slightly worn materials.' },
  { id: 'minimal', name: 'Минимализм', image: minimal, shape: 'square', suffix: 'a minimalist poster. One main subject, a few large simple shapes, plenty of calm empty space. Soft light and long shadows create depth. Three or four warm natural colors, subtle grain.' },
  { id: 'card', name: 'Открытка', image: card, shape: 'portrait', suffix: 'a cozy greeting card painted in gouache. Soft matte brushstrokes, charming details, warm gentle colors, light clean background. The artwork and any lettering fit fully inside the sheet with comfortable margins. If lettering is requested, it is short and beautifully hand-lettered.' },
  { id: 'fantasy', name: 'Фэнтези', image: fantasy, shape: 'landscape', suffix: 'a fairytale fantasy illustration, painterly digital art. A vast mysterious world, layers of mist fading into the distance, soft light breaking through the haze. Muted cool palette with golden accents, a feeling of silence and wonder.' },
];
