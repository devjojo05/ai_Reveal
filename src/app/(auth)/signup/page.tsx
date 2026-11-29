import { redirect } from "next/navigation";

/** L'inscription et la connexion sont la même étape : la signature du wallet crée le compte. */
export default function SignupPage() {
  redirect("/login");
}
