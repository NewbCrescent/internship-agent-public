import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Track 112: the Review Queue was removed (auto-submit starts prepared applications; the Answer inbox holds your questions). Old links land on the inbox. */
export default function ReviewRedirect(): never {
  redirect("/answers");
}
