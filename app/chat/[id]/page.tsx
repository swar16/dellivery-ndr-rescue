import { Customer } from "../../common";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <Customer id={(await params).id} />;
}
