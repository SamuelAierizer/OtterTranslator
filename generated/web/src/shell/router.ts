import { createRouter, type Router, type RouterHistory } from 'vue-router';
import { onSignedOut } from '@/lib/api';
import { session } from '@/lib/session';
import { collectFeatures, type Feature } from './features';

export function createAppRouter(features: Feature[], history: RouterHistory): Router {
  const { nav, routes } = collectFeatures(features);
  const home = nav[0].to;
  const router = createRouter({
    history,
    routes: [...routes, { path: '/:unknown(.*)*', redirect: home }],
  });

  router.beforeEach(async (to) => {
    const { user } = await session.ensure();
    if (to.meta.always) return true;
    if (!to.meta.public && !user) {
      const origin = to.redirectedFrom?.fullPath ?? to.fullPath;
      return { path: '/signin', query: origin === '/' || origin === home ? {} : { to: origin } };
    }
    return to.meta.public && user ? home : true;
  });

  // The session ended while the app was open.
  onSignedOut(() => {
    const { fullPath, meta } = router.currentRoute.value;
    if (meta.public) return;
    session.forget();
    void router.push({ path: '/signin', query: { expired: '1', to: fullPath } });
  });
  return router;
}
