import { Cormorant_Garamond, Plus_Jakarta_Sans } from 'next/font/google';

export const hubDisplayFont = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-gh-display',
  display: 'swap',
});

export const hubSansFont = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-gh-sans',
  display: 'swap',
});
