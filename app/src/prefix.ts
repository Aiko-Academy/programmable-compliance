// Le prefixe du chemin de l'app : vide a la racine (en direct, port 4320), ou le premier segment de l'URL quand il
// n'est pas une route de l'app (derriere nginx, sous le prefixe de la plateforme). Le chemin est derive, jamais code
// en dur.
const ROUTES = ['transfer', 'repo', 'stablecoin', 'policy-manager', 'records', 'toolkit'];
export function basePrefix(): string {
  const segment = window.location.pathname.split('/').filter(Boolean)[0];
  return segment && !ROUTES.includes(segment) ? `/${segment}` : '';
}
