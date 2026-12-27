import { Composition } from 'remotion';
import { FILM_TOTAL, JarvisFilm } from './latent/Main';

export const Root: React.FC = () => (
  <Composition
    id="JarvisPromo"
    component={JarvisFilm}
    durationInFrames={FILM_TOTAL}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={{ bgm: true }}
  />
);
