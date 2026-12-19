import Link from "next/link";
import Image from "next/image";
import { DEMO_LISTING_PAGES as demos } from "@/demo/listings";


export default async function DemoListingPage({ params }: { params: Promise<{ listing: string }> }) {
  const { listing: id } = await params;
  const flat = demos[id as keyof typeof demos] ?? demos["1"];
  return <main className="nh-demo-listing-page">
    <div className="nh-demo-browser"><span>● ● ●</span><strong>listings.example/hdb/{flat.address.toLowerCase().replace(/^blk /, "").replace(/\s+/g, "-")}</strong><span>Sample listing site</span></div>
    <div className="nh-demo-sitebar"><b>Sample Listings</b><span>Buy · Rent · Sold prices</span></div>
    <article className="nh-demo-listing" data-demo-id="mock-listing">
      <div className="nh-demo-listing-gallery" role="group" aria-label="Illustrative property photos">
        {flat.photos.map((photo, index) => <div className="nh-demo-listing-photo" key={photo.src}><Image src={photo.src} alt={photo.alt} fill priority={index === 0} sizes="(max-width: 767px) 100vw, 50vw" /></div>)}
      </div>
      <div className="nh-demo-listing-details">
        <p className="nh-demo-listing-kicker">HDB RESALE · {flat.town.toUpperCase()}</p>
        <h1>{flat.address}</h1>
        <p className="nh-demo-listing-address">{flat.town}, Singapore</p>
        <strong className="nh-demo-listing-price">{flat.price}</strong>
        <div className="nh-demo-listing-facts"><span>{flat.area} floor area</span><span>{flat.lease}</span><span>{flat.flatType}</span><span>{flat.transit}</span></div>
        <section className="nh-demo-listing-note" aria-labelledby="seller-note-heading">
          <h2 id="seller-note-heading">Note from the owner</h2>
          <p className="nh-demo-listing-copy">“{flat.ownerNote}”</p>
        </section>
        <p className="nh-demo-listing-disclaimer">Fictional listing page for the NearHome walkthrough. Photos and owner note are illustrative.</p>
        <Link href="/session/demo-session" className="nh-demo-return">Return to NearHome to paste the listing →</Link>
      </div>
    </article>
    <p className="nh-demo-listing-hint">Select the page and copy it with the keyboard shortcuts shown in the demo.</p>
  </main>;
}
