import { DelimaRoot } from "@/src/application/DelimaRoot";

export const dynamic = "force-dynamic";

export default function Home() {
  // GIPHY web keys are sent to the browser so searches go directly to GIPHY.
  const giphyApiKey = process.env.DELIMA_GIPHY_API_KEY?.trim();
  return <DelimaRoot giphyApiKey={giphyApiKey} />;
}
