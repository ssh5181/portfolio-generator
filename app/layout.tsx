import type { Metadata } from "next";
import "./globals.css";

const title = "학습자중심수업 결과 포트폴리오 작성";
const description = "결과 포트폴리오를 입력하고 한글(hwpx) 서식 그대로 내려받습니다.";

// 파비콘과 공유 썸네일은 app/ 폴더의 favicon.ico, icon.png, apple-icon.png, opengraph-image.png를 Next.js가 자동으로 연결한다.
export const metadata: Metadata = {
  metadataBase: new URL("https://portfolio-generator-steel.vercel.app"),
  title,
  description,
  openGraph: { title, description, url: "/", siteName: "경상국립대학교", locale: "ko_KR", type: "website" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
