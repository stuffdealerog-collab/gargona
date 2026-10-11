// #home — Home dashboard (DESIGN §5.3) on a mock engine. See ../home-route.tsx for hash params:
//   #home · #home?theme=light&lang=uz · #home?projects=0 · #home?licence=expiring · #home?view=projects&list=1
import { HomePlayground, sheetFromQuery } from "../home-route";

export const meta = { title: "Главная (§5.3)", order: 3 };

export default function HomeRoute() {
  return <HomePlayground sheet={sheetFromQuery(null)} />;
}
