// ============================================================
// AIR LAB NEWS — 広告ゼロの自分用ニュース（GASバックエンド）
// ------------------------------------------------------------
// 使い方（初回だけ）:
//   1. このファイルを Apps Script の Code.gs に貼る
//   2. index.html を Apps Script の HTMLファイル「index」に貼る
//   3. エディタ上で関数 setup を選んで実行（権限の承認が出る）
//   4. デプロイ → 新しいデプロイ → ウェブアプリ（画面は GitHub Pages、GASは ?api= でJSONを返す）
//        実行ユーザー: 自分 / アクセスできるユーザー: 全員
//   5. 出てきたURLをiPhoneのSafariで開いて「ホーム画面に追加」
//
// 以後は30分ごとに自動でニュースを集め直す（トリガー refresh）。
// 媒体を足したい／減らしたいときは下の TABS を直して保存するだけ。
// ============================================================

const APP_NAME = 'AIR LAB NEWS';
const DATA_FILE = 'airlab_news_data.json';   // Driveに置くキャッシュ
const MAX_PER_FEED = 40;                     // 1媒体あたり最大件数
const MAX_PER_TAB = 150;                     // 1タブあたり最大件数
const MAX_AGE_DAYS = 4;                      // これより古い記事は捨てる
const DROP_SOURCES = ['YouTube', 'NHK', '日本海新聞', '鳥取県ニュース', 'TBS NEWS DIG'];   // TBS NEWS DIG は広告ブロックを外せという壁が出るので外した（2026-11-26）     // 日本海新聞は会員限定で読めないので外した（2026-10-12。'鳥取県ニュース' はその旧ラベル） // この媒体名の記事は全タブで捨てる（動画など。NHKは開くたびに受信契約の確認が出るので外した 2026-10-08）
const SUMMARY_LEN = 110;                     // 要約の文字数

// ---------- 2026-11-26 の作り直し ----------
// iller「トップがつまらん。お前が思うように作り変えてくれ。ハングルは読めない」。
//   ・記事は Yahoo!ニュースの配信ぶんを主に使う（全文が読める・壁が出ない・写真が付く）
//   ・トップの「主なニュース」は Yahoo!トピックス（編集部が選んだ話）。スポーツとエンタメは除く
//   ・朝日・毎日・日経（会員限定が多い）と TBS NEWS DIG（広告の壁）は外した
//   ・ハングルの題名は全タブで捨てる
const GEN = '2026-11-26a';   // これを変えると、国内・鳥取・K-POP の前回キャッシュを捨てて集め直す

// Yahoo!ニュースの媒体別フィード（題名の後ろに「(媒体名)」が付く。写真と要約あり）
function yh(id) { return 'https://news.yahoo.co.jp/rss/media/' + id + '/all.xml'; }
// Yahoo!トピックス（編集部が選んだ 8 本。リンク先は pickup ページ）
function yt(cat) { return 'https://news.yahoo.co.jp/rss/topics/' + cat + '.xml'; }

const HANGUL = /[\uac00-\ud7a3]/;
// 開くと「広告ブロックを外せ」という壁が出るサイト。ここへ直接飛ぶ記事は捨てて、同じ媒体の Yahoo!ニュース版で読む
//   newsdig.tbs.co.jp（2026-11-26）、kuruma-news.jp（2026-11-27）
const WALL_HOSTS = /^https?:\/\/([^\/]+\.)?(newsdig\.tbs\.co\.jp|kuruma-news\.jp)\//;
// 記事ではないもの（写真ページ・動画だけ・番組の宣伝・会員向けサービスの入口）
const JUNK_TITLE = /^画像・写真|^写真特集|^【動画】|^【ノーカット】|【ノーカット】|iJAMP|every\.特集|^時事ドットコム|の写真・画像|^\[写真\]|フォトギャラリー|ライブ配信中|^【速報中】|\(@[\w]+\) on X$| on X$/;
// スポーツと芸能（ニュースのタブとトップには入れない）。題名で判定するので取りこぼしはある
const NOT_NEWS = new RegExp([
  'プロ野球', '野球', '甲子園', '大谷翔平', '大谷', 'ドジャース', '大リーグ', 'MLB', '侍ジャパン', 'WBC',
  'Jリーグ', 'J[1-4１-４]', 'サッカー', 'W杯', 'ワールドカップ', 'ボクシング', '防衛に成功', '王座', '大相撲', '力士', '横綱', '大関', '(初|春|夏|秋|九州|名古屋)場所',
  '五輪', 'オリンピック', 'パラリンピック', 'ゴルフ', 'テニス', '卓球', 'バドミントン', 'バスケ', 'Bリーグ', 'NBA', 'ラグビー', 'バレーボール',
  '駅伝', 'マラソン', 'フィギュア', 'スピードスケート', 'スキージャンプ', '柔道', 'レスリング', '競泳', '競馬', '騎手', '選手権', 'グランプリ',
  '[0-9０-９]+勝目', '完封', '本塁打', 'ホームラン', '打点', '登板', '移籍', '契約更改', '自由契約', '戦力外', 'ドラフト', 'FA宣言', '現役引退',
  '結婚を?発表', '熱愛', '離婚を?発表', '第[0-9０-９一二三四五]子', '妊娠を?発表', '女優', '俳優', '主演', '紅白', '歌手', 'アイドル', 'タレント', '芸人', 'お笑い', '声優',
  '興行収入', '映画祭', 'STARTO', '乃木坂', '日向坂', '櫻坂', 'AKB', 'モデルの', 'グラビア', '占い', '星座'
].join('|'));

// 鳥取県タブ：島根だけの話は外す（山陰の放送局は島根の話が多い）
const TOTTORI = /鳥取|米子|倉吉|境港|北栄|琴浦|湯梨浜|三朝|大山|岩美|八頭|智頭|若桜|日南町|日野|江府|伯耆|南部町|日吉津|とっとり|皆生|砂丘/;
const SHIMANE = /島根|松江|出雲|浜田|益田|大田市|安来|江津|雲南|隠岐|津和野|奥出雲|邑南|美郷町|川本町|吉賀|飯南|海士|西ノ島|知夫|石見|宍道湖|アクアス/;
const QUAKE_ELSEWHERE = /^(?![^|]*(鳥取|島根))[^|]*震度[0-9０-９][^|]*地震詳細/;   // 鳥取・島根以外の地震速報
function notLocal_(s, it) { const t = it ? it.t : s; return QUAKE_ELSEWHERE.test(s) || JUNK_TITLE.test(t) || (SHIMANE.test(t) && !TOTTORI.test(t)); }   // 島根かどうかは題名だけで見る（要約に「山陰」「鳥取」が出るだけの記事を残さない）
function notJunk_(s, it) { return JUNK_TITLE.test(it ? it.t : s); }
function notNews_(s, it) { const t = it ? it.t : s; return JUNK_TITLE.test(t) || NOT_NEWS.test(t); }
// ---------- 国内政治（トップの「政治」の段に使う。2026-11-26 iller「トップに国内政治を増やしてくれ」） ----------
// Yahoo!ニュースに政治だけのフィードは無いので、通信社・新聞・テレビの記事を題名の言葉で選ぶ
const POLITICS = new RegExp([
  '首相', '総理', '官房長官', '内閣', '閣僚', '閣議', '大臣', '副大臣', '政務官', '担当相',
  '外相', '財務相', '防衛相', '総務相', '法相', '文科相', '厚労相', '農相', '農水相', '経産相', '国交相', '環境相', '復興相', 'デジタル相', '経済再生相', '経済安保相', 'こども相',
  '国会', '衆院', '参院', '衆議院', '参議院', '予算委', '党首討論', '代表質問', '与党', '野党', '与野党',
  '自民', '自公', '立憲', '立民', '維新', '公明', '国民民主', '共産党', 'れいわ', '参政党', '保守党', '社民', '中道改革', 'チームみらい',
  '党首', '代表選', '総裁', '幹事長', '政調会長', '総務会長', '国対委員長', '選対委員長',
  '選挙', '解散', '公示', '出馬', '立候補', '補正予算', '予算案', '法案', '改正案', '問責', '不信任', '政権', '官邸',
  '政府[がはも、・]', '政府方針', '政府案', '知事', '市長選', '町長選', '支持率', '世論調査', '憲法', '改憲', '安保3文書', '安保関連', '防衛費', '増税', '減税', '消費税', '給付金',
  '政治資金', '献金', '裏金', '政倫審', '議員', '税制改正', '税調', '骨太'
].join('|'));
// 外国の政治（国内の話と一緒に出てこないかぎり外す）
const FOREIGN_POL = /米国|米大統領|米政権|米議会|米上院|米下院|米中|米露|トランプ|バンス|プーチン|ロシア|ウクライナ|ゼレンスキー|中国|習近平|韓国|北朝鮮|金正恩|台湾|英国|英首相|イギリス|フランス|仏大統領|ドイツ|独首相|イタリア|EU|欧州|イスラエル|ネタニヤフ|ガザ|イラン|インド|豪|カナダ|ブラジル|ベネズエラ|タイ|フィリピン|ミャンマー|ネパール|エジプト|トルコ|シリア|香港/;
const DOMESTIC_ANCHOR = /日本|高市|国会|衆院|参院|自民|与党|野党|官房長官|外相|防衛相|日米|日中|日韓|日露|日朝|日台|訪日|来日/;
function onlyPolitics_(s, it) {
  const t = it ? it.t : s;
  if (/^◎|：地域ニュース$/.test(t)) return false;          // 時事の一行速報、読売の地方版
  if (it && /iJAMP/.test(it.s || '')) return false;       // 時事の会員向けサービス
  if (!POLITICS.test(t)) return false;
  if (FOREIGN_POL.test(t) && !DOMESTIC_ANCHOR.test(t)) return false;
  return true;
}

// 媒体ごとの順繰りに並べ直す。items は新しい順で渡す。1 巡ごとに各媒体から w 本（無指定は 1 本）ずつ取り、巡の中は新しい順。
// 上限で切るのはこの後なので、本数の少ない媒体は全部残り、多い媒体の古いぶんから落ちる
function mixBySource_(items, feeds) {
  const w = {}; (feeds || []).forEach(f => { w[f.name] = f.w || 1; });
  const q = {}; const order = [];
  items.forEach(it => { if (!q[it.s]) { q[it.s] = []; order.push(it.s); } q[it.s].push(it); });
  const out = [];
  while (out.length < items.length) {
    const round = [];
    order.forEach(s => { for (let i = 0; i < (w[s] || 1) && q[s].length; i++) round.push(q[s].shift()); });
    round.sort((a, b) => (b.d || 0) - (a.d || 0));
    Array.prototype.push.apply(out, round);
  }
  return out;
}

// ルールは正規表現でも関数でもいい
function hit_(rule, s, it) { return typeof rule === 'function' ? !!rule(s, it) : rule.test(s); }

// Googleニュース検索をRSSとして使う（公式RSSが無い媒体用）
function gn(q) {
  return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=ja&gl=JP&ceid=JP:ja';
}

// 英語圏のGoogleニュース（アフターパーツ・SEMA など海外の情報用）
function gnEn(q) {
  return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-US&gl=US&ceid=US:en';
}

// 韓国現地のGoogleニュース（翻訳メディアを待たずに原文を拾う）
function gnKo(q) {
  return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=ko&gl=KR&ceid=KR:ko';
}

// ---------- K-POP の「これだけ」リスト ----------
// 英字は前後に英字が無いとき、カタカナは前後にカタカナが無いときだけ当たる（LIVE の IVE、レイアウトの レイ を拾わない）
const KPOP_GROUPS_EN = ['i-dle', '\\(G\\)I-DLE', 'IVE', 'BABYMONSTER', 'BABY MONSTER', 'ITZY', 'NMIXX', "Baby DON'?T Cry", 'YOUNG POSSE', 'UNCHILD', 'RESCENE', 'aespa'];
const KPOP_GROUPS_JA = ['アイドゥル', 'アイヴ', 'ベビモン', 'ベモン', 'ベイビーモンスター', 'イッチ', 'エンミックス', 'ベイビー・ドン・クライ', 'ベイビードンクライ', 'ベイビードントクライ', 'ヤングパッシ', 'ヤングポッセ', 'ヤングパシー', 'アンチャイルド', 'リセンヌ', 'エスパ'];
const KPOP_MEMBERS_EN = ['Wonyoung', 'Yujin', 'Gaeul', 'Leeseo', 'Yeji', 'Ryujin', 'Chaeryeong', 'Miyeon', 'Minnie', 'Soyeon', 'Yuqi', 'Shuhua', 'Ahyeon', 'Pharita', 'Chiquita', 'Haewon', 'Sullyoon', 'Kyujin', 'Jiwoo', 'Ruka',
  'Yihyun', 'Kumi', 'Beni', 'Sunhye', 'Yeonjung', 'Jiana', 'Doeun', 'Jieun', 'Heekie', 'Evon', 'Haeun', 'Yeeun', 'Woni', 'Zena', 'Karina', 'Giselle', 'Ningning'];
const KPOP_MEMBERS_JA = [
  'ミヨン', 'ミンニ', 'ソヨン', 'ウギ', 'シュファ',                          // i-dle
  'ユジン', 'ガウル', 'レイ', 'ウォニョン', 'リズ', 'イソ',                    // IVE
  'ルカ', 'パリタ', 'アサ', 'アヒョン', 'ラミ', 'ローラ', 'チキータ',           // BABYMONSTER（ja.wikipedia 準拠）
  'イェジ', 'リア', 'リュジン', 'チェリョン', 'ユナ',                          // ITZY
  'リリー', 'ヘウォン', 'ソリュン', 'ベイ', 'ジウ', 'キュジン', 'ギュジン',      // NMIXX（KYUJIN は キュジン/ギュジン 両表記あり）
  'イヒョン', 'クミ', 'ミア', 'ベニ',                                          // Baby DONT Cry（P NATION、2025-06 デビュー）
  'ソネ', 'ヨンジョン', 'ジアナ', 'ドウン', 'ジウン',                          // YOUNG POSSE（DSP、2023 デビュー）
  'イェウン', 'ヒキ', 'ティナ', 'イボン', 'アコ', 'ハウン',                    // UNCHILD（High Up、2026-04-21 デビュー。韓4・日1・中1）
  'ウォニ', 'リヴ', 'ミナミ', 'メイ', 'ゼナ', 'ジェナ',                         // RESCENE（THE MUZE、2024-03-26 デビュー。ZENA は ゼナ/ジェナ 両表記あり）
  'カリナ', 'ジゼル', 'ウィンター', 'ニンニン',                                // aespa（SM）
];
// ハングル表記（韓国現地の記事用）。普通の単語と同じ綴りになるものは入れない
//  例: アイドルの아이들は「子どもたち」、ITZYの있지は「〜だよね」と同綴りなので不採用。公式の여자아이들だけ使う
const KPOP_GROUPS_KO = ['아이브', '에스파', '여자아이들', '베이비몬스터', '엔믹스', '리센느', '영파씨', '언차일드'];
const KPOP_MEMBERS_KO = ['안유진', '장원영', '카리나', '닝닝', '지젤', '미연', '민니', '소연', '우기', '슈화',
  '예지', '류진', '채령', '설윤', '해원', '규진', '아현', '파리타', '치키타'];

const KPOP_ONLY = new RegExp(
  '(?<![A-Za-z])(' + KPOP_GROUPS_EN.concat(KPOP_MEMBERS_EN).join('|') + ')(?![A-Za-z])' +
  '|(?<![ァ-ヶー])(' + KPOP_GROUPS_JA.concat(KPOP_MEMBERS_JA).join('|') + ')(?![ァ-ヶー])', 'i');   // ハングルの名前は使わない（2026-11-26 iller「ハングルは読めない」）

// ---------- タブと媒体 ----------
const TABS = [
  { id: 'local', name: '鳥取県', color: '#a8683a',
    not: notLocal_,
    feeds: [
    // 山陰の放送局と新聞を Yahoo!ニュースの配信で読む（BSS は元サイトだと広告の壁が出る）
    { name: 'BSS山陰放送', url: yh('bss') },
    { name: '日本海テレビ', url: yh('nkt') },
    { name: 'TSKさんいん中央テレビ', url: yh('tsk') },
    { name: '山陰中央新報', url: yh('saninchuo') },
    { name: '中海テレビ放送', url: yh('chukaiv') },
  ]},
  { id: 'japan', name: 'ニュース', color: '#3f7d5c',
    not: notNews_,
    feeds: [
    { name: '共同通信', url: yh('kyodonews') },
    { name: 'テレビ朝日', url: yh('ann') },
    { name: '産経新聞', url: yh('san') },
    { name: 'BBC News', url: yh('bbc') },
    { name: 'CNN', url: yh('cnn') },
    { name: '時事通信', url: gn('site:jiji.com') },
    { name: '読売新聞', url: gn('site:yomiuri.co.jp') },
    { name: 'ロイター', url: gn('site:jp.reuters.com') },
  ]},
  // 画面のタブには出さない（hidden）。トップの「政治」の段だけが使う
  { id: 'politics', name: '政治', color: '#3f7d5c', hidden: true,
    only: onlyPolitics_,
    not: notNews_,
    feeds: [
    { name: '共同通信', url: yh('kyodonews') },
    { name: '産経新聞', url: yh('san') },
    { name: 'テレビ朝日', url: yh('ann') },
    { name: 'FNN', url: yh('fnnprimev') },
    { name: '時事通信', url: gn('site:jiji.com 政治') },
    { name: '読売新聞', url: gn('site:yomiuri.co.jp 政治') },
  ]},
  { id: 'claude', name: 'Claude', color: '#a75d3f',
    dropSrc: /BigGo|Moomoo|moomoo|BeInCrypto|Investing\.com|株探|みんかぶ|Kabutan|FX/,   // 株・暗号資産の宣伝サイトは外す
    feeds: [
    { name: 'Claude', url: gn('Anthropic Claude') },
    { name: 'Claude Code', url: gn('Claude Code') },
    { name: 'Anthropic', url: gn('Anthropic') },
  ]},
  // 読み物：ロケニュー・ギズモード・テクノロジーの3タブをまとめて、軽い読み物の媒体を足した（2026-12-05 iller「それらまとめた読み物のタブがほしい」「ギズモードもその中でいい」）
  // mix: 新しい順ではなく媒体ごとの順繰りで並べる（本数の多いテクノロジーの媒体に、ロケニューやカラパイアが埋もれるため。
  //      2026-12-05 iller「お前の言う通りの事態だ」）。w は 1 巡で出す本数。軽い読み物の 4 媒体は 2 本ずつ、ほかは 1 本ずつ
  { id: 'read', name: '読み物', color: '#9a6b3c', mix: true,
    dropSrc: /^Impress Watch$/,   // フィードを外しただけだと、前回までに貯めた記事が最大 4 日残る。貯めた分もここで捨てる
    feeds: [
    { name: 'ロケットニュース24', url: 'https://rocketnews24.com/feed/', w: 2 },
    { name: 'ギズモード', url: 'https://www.gizmodo.jp/feed/index.xml' },
    { name: 'カラパイア', url: 'https://karapaia.com/feed', w: 2 },
    { name: 'ナゾロジー', url: 'https://nazology.kusuguru.co.jp/feed', w: 2 },
    { name: 'らばQ', url: 'http://labaq.com/index.rdf', w: 2 },
    // テクノロジーのタブもここにまとめた（2026-12-05 iller「テクノロジーも読み物に入れちゃって」）
    // Impress Watch は外した（2026-12-05 iller「impressいらないな」）
    { name: 'ITmedia', url: 'https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml' },
    { name: 'CNET Japan', url: 'https://feeds.japan.cnet.com/rss/cnet/all.rdf' },
    { name: 'GIGAZINE', url: 'https://gigazine.net/news/rss_2.0/' },
    { name: 'テクノエッジ', url: 'https://www.techno-edge.net/rss20/index.rdf' },
    { name: 'BRIDGE', url: 'https://thebridge.jp/feed' },
  ]},
  { id: 'car', name: '自動車', color: '#6b6f8a', feeds: [
    { name: 'Car Watch', url: 'https://car.watch.impress.co.jp/data/rss/1.0/car/feed.rdf' },
    { name: 'レスポンス', url: 'https://response.jp/rss20/index.rdf' },
    { name: 'webCG', url: 'https://www.webcg.net/list/feed/rss' },
    { name: 'くるまのニュース', url: yh('kurumans') },   // 元サイトは広告の壁が出るので Yahoo!ニュース版（2026-11-27）
  ]},
  // K-POP: 好きなグループの話だけ（only に当たらない記事は捨てる。ボーイズはここで消える）
  { id: 'kpop', name: 'K-POP', color: '#8c5a86',
    only: KPOP_ONLY,
    not: notJunk_,
    feeds: [
    { name: 'Soompi', url: 'https://www.soompi.com/feed' },
    { name: 'Koreaboo', url: 'https://www.koreaboo.com/feed/' },
    // 韓国現地（ハングル）のフィードは外した（2026-11-26）
    { name: 'Kstyle', url: yh('kstylens') },
    { name: 'モデルプレス', url: yh('mdpr') },
    { name: 'Kpop monster', url: 'https://www.kpopmonster.jp/?feed=rss2' },
    { name: 'wowkorea', url: gn('site:wowkorea.jp') },
    { name: 'danmee', url: 'https://danmee.jp/feed/' },
    { name: 'i-dle', url: gn('i-dle アイドゥル') },
    { name: 'IVE', url: gn('IVE アイヴ') },
    { name: 'BABYMONSTER', url: gn('BABYMONSTER') },
    { name: 'ITZY', url: gn('ITZY') },
    { name: 'NMIXX', url: gn('NMIXX') },
    { name: 'Baby DONT Cry', url: gn('"Baby DONT Cry"') },
    { name: 'YOUNG POSSE', url: gn('"YOUNG POSSE"') },
    { name: 'UNCHILD', url: gn('UNCHILD K-POP') },
    { name: 'RESCENE', url: gn('RESCENE') },
    { name: 'aespa', url: gn('aespa') },
  ]},
  { id: 'pogo', name: 'ポケモンGO', color: '#4d7d8c', feeds: [
    { name: 'Pokémon GO 公式', url: 'https://pokemongo.com/feed?hl=ja', jaOnly: true },   // 英語版の重複は捨てる
    { name: 'ポケモンGO', url: gn('ポケモンGO') },
    // GameWith の RSS は Google のサーバーからだと HTTP 403 で取れないので外した（2026-09-08）
  ]},
];

// 天気は気象庁から取る。前は Open-Meteo だったが、Apps Script は Google の共有 IP から出るので
// 他人の分まで合算されて 1 日の上限（429）に当たり、出ない時間帯が多かった（2026-09-26）。
const JMA_FORECAST_URL = 'https://www.jma.go.jp/bosai/forecast/data/forecast/310000.json';
const JMA_AREA = '310020';        // 鳥取県 中・西部（北栄町はここ）
const JMA_TEMP_POINT = '69122';   // 予報の気温は鳥取の地点。週間予報に気温があるのはここだけ
const JMA_AMEDAS_LATEST = 'https://www.jma.go.jp/bosai/amedas/data/latest_time.txt';
const JMA_AMEDAS_POINT = 'https://www.jma.go.jp/bosai/amedas/data/point/69101/';   // いまの気温は倉吉（北栄町の隣）
const JMA_OVERVIEW_URL = 'https://www.jma.go.jp/bosai/forecast/data/overview_forecast/310000.json';

// ============================================================
// Web（ここから下は普段触らない）
// ============================================================
function doGet(e) {
  // ?api=data / tabs / refresh → JSONを返す（GitHub Pages 側の画面が使う）
  const api = e && e.parameter && e.parameter.api;
  if (api) {
    let body;
    if (api === 'tabs') body = JSON.stringify(getTabs());
    else if (api === 'refresh') body = refreshNow();
    else body = getData();
    return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
  }
  // それ以外 → 画面そのもの（予備。普段は GitHub Pages のURLを使う）
  const t = HtmlService.createTemplateFromFile('index');
  t.appName = APP_NAME;
  return t.evaluate()
    .setTitle(APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// 画面から呼ばれる：キャッシュを返す
function getData() {
  const raw = readCache_();
  if (raw) return raw;
  refresh();
  return readCache_();
}

// 画面から呼ばれる：いま集め直して返す
function refreshNow() {
  refresh();
  return readCache_();
}

// 画面から呼ばれる：タブ定義（名前と色）
function getTabs() {
  return TABS.filter(t => !t.hidden).map(t => ({ id: t.id, name: t.name, color: t.color }));
}

// ============================================================
// 初回セットアップ（手動で1回だけ実行）
// ============================================================
function setup() {
  ScriptApp.getProjectTriggers().forEach(tr => {
    if (tr.getHandlerFunction() === 'refresh') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('refresh').timeBased().everyMinutes(30).create();
  refresh();
  Logger.log('setup 完了。30分ごとに refresh が動きます。');
}

// ============================================================
// 収集（トリガーで30分ごと）
//   ・6媒体ずつまとめて取りに行く（1つが遅くても全体が止まらない）
//   ・全体で4分を超えたら残りは諦めて、前回の記事を使う
//   ・前回のキャッシュと合流させるので、1回取れなくても記事が消えない
// ============================================================
const FETCH_CHUNK = 6;
const FETCH_BUDGET_MS = 240000;

function refresh() {
  const start = Date.now();
  // 同時に2本走らせない（前の回が長引いているときは今回は見送る）
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { console.log('refresh: 前の回がまだ動いているので見送り'); return; }
  try { refreshBody_(start); } finally { lock.releaseLock(); }
}

function refreshBody_(start) {
  const reqs = [];
  const meta = [];
  TABS.forEach(tab => tab.feeds.forEach(f => {
    reqs.push({ url: f.url, muteHttpExceptions: true, followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (AIR LAB NEWS; personal RSS reader)' } });
    meta.push({ tab: tab.id, feed: f, only: tab.only || null, not: tab.not || null, dropSrc: tab.dropSrc || null });
  }));

  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  const byTab = {};
  const errors = [];
  const timing = [];
  TABS.forEach(t => byTab[t.id] = []);

  const handle = (m, r) => {
    try {
      const code = r.getResponseCode();
      if (code !== 200) { errors.push(m.feed.name + ' HTTP ' + code); return; }
      const body = r.getContentText('UTF-8');
      const items = m.feed.type === 'delish' ? parseDelish_(body) : parseFeed_(body);
      items.slice(0, MAX_PER_FEED).forEach(it => {
        if (!it.t || !it.u) return;
        if (it.d && it.d < cutoff) return;
        if (m.feed.jaOnly && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(it.t)) return;   // 日本語が無い＝英語版
        if (HANGUL.test(it.t)) return;                                             // ハングルの題名は読めないので捨てる
        if (WALL_HOSTS.test(it.u)) return;                                         // 広告の壁が出るサイトへ直接飛ぶ記事
        if (m.not && hit_(m.not, it.t + ' ' + (it.x || ''), it)) return;               // タブの「これは捨てる」ルール
        if (m.only && !hit_(m.only, it.t + ' ' + (it.x || ''), it)) return;          // タブの「これだけ」ルール（題名＋要約で判定。関数なら記事ごと渡す）
        it.s = it.s || m.feed.name;
        if (dropSrc_(it.s) || HANGUL.test(it.s)) return;                           // 媒体名がハングル＝記事も韓国語
        if (m.dropSrc && m.dropSrc.test(it.s)) return;
        byTab[m.tab].push(it);
      });
    } catch (err) { errors.push(m.feed.name + ' ' + err); }
  };

  for (let i = 0; i < reqs.length; i += FETCH_CHUNK) {
    if (Date.now() - start > FETCH_BUDGET_MS) {
      errors.push('時間切れ: ' + meta.slice(i).map(m => m.feed.name).join(','));
      break;
    }
    const names = meta.slice(i, i + FETCH_CHUNK).map(m => m.feed.name).join(',');
    console.log('fetch: ' + names);                       // 途中で落ちたとき、どこまで行ったか実行ログで分かるように
    const t0 = Date.now();
    let rs = [];
    try { rs = UrlFetchApp.fetchAll(reqs.slice(i, i + FETCH_CHUNK)); }
    catch (err) { errors.push('fetchAll ' + names + ' ' + err); continue; }
    const t1 = Date.now();
    rs.forEach((r, j) => handle(meta[i + j], r));
    timing.push(names + ' fetch ' + (t1 - t0) + 'ms / parse ' + (Date.now() - t1) + 'ms');
  }
  console.log('fetch done ' + (Date.now() - start) + 'ms');

  // 前回のキャッシュと合流（取れなかった媒体の記事を残す）。ただし今のルールで捨てるものは残さない
  const jaOnlySrc = {}; TABS.forEach(t => t.feeds.forEach(f => { if (f.jaOnly) jaOnlySrc[f.name] = 1; }));
  const onlyOf = {}; TABS.forEach(t => { if (t.only) onlyOf[t.id] = t.only; });
  const notOf  = {}; TABS.forEach(t => { if (t.not)  notOf[t.id]  = t.not;  });
  const srcOf = {}; TABS.forEach(t => { if (t.dropSrc) srcOf[t.id] = t.dropSrc; });
  const dropOld_ = (id, it) => dropSrc_(it.s) || WALL_HOSTS.test(it.u) || HANGUL.test(it.t) || HANGUL.test(it.s) || (srcOf[id] && srcOf[id].test(it.s)) || (jaOnlySrc[it.s] && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(it.t)) || (onlyOf[id] && !hit_(onlyOf[id], it.t + ' ' + (it.x || ''), it)) || (notOf[id] && hit_(notOf[id], it.t + ' ' + (it.x || ''), it));
  let old = null;
  const tc = Date.now();
  try { old = JSON.parse(readCache_() || 'null'); } catch (e) {}
  timing.push('cache-read ' + (Date.now() - tc) + 'ms');
  console.log('cache read ' + (Date.now() - tc) + 'ms');
  const fresh = { japan: 1, local: 1, kpop: 1 };   // 作り直しの回（GEN が変わった回）は、この 3 タブの前回ぶんを使わない
  if (old && old.tabs) {
    Object.keys(byTab).forEach(id => {
      if (old.gen !== GEN && fresh[id]) return;
      (old.tabs[id] || []).forEach(it => {
        if (it.u) it.u = decode_(it.u);   // 前回ぶんに残ってる「&#45;」入りのリンクも直す
        if (it.d && it.d >= cutoff && !dropOld_(id, it)) byTab[id].push(it);
      });
    });
  }

  // タブ内の重複を消して新しい順に
  Object.keys(byTab).forEach(id => {
    const seen = {}; const keys = []; const bySrc = {};
    byTab[id] = byTab[id]
      .map((it, i) => ({ it: it, i: i })).sort((a, b) => (aggRank_(a.it.s) - aggRank_(b.it.s)) || ((b.it.d || 0) - (a.it.d || 0)) || (a.i - b.i)).map(o => o.it)   // 元の媒体を先に、同じなら新しいほうを先に
      .filter(it => {
        const k = normTitle_(it.t); if (seen[it.u] || sameStory_(keys, k)) return false;
        // 同じ媒体の出し直し（「約1.5億」→「約1.5億円」のような書き換え）は新しいほうだけ残す
        const g = grams_(k); const list = bySrc[it.s] || (bySrc[it.s] = []);
        for (let i = 0; i < list.length; i++) if (simGrams_(list[i], g) >= 0.75) return false;
        list.push(g); seen[it.u] = 1; keys.push(k); return true;
      })
      .sort((a, b) => (b.d || 0) - (a.d || 0));
    const tab = TABS.filter(t => t.id === id)[0];
    if (tab && tab.mix) byTab[id] = mixBySource_(byTab[id], tab.feeds);
    byTab[id] = byTab[id].slice(0, MAX_PER_TAB);
  });

  // トップの「主なニュース」
  const tp = Date.now();
  const pk = collectPicks_(old, errors);
  timing.push('picks ' + (Date.now() - tp) + 'ms');
  console.log('picks ' + (Date.now() - tp) + 'ms');

  const tw = Date.now();
  const weather = fetchWeather_(old && old.weather);
  timing.push('weather ' + (Date.now() - tw) + 'ms');
  console.log('weather ' + (Date.now() - tw) + 'ms');
  const data = {
    updated: Date.now(),
    gen: GEN,
    picks: pk.picks,
    pickSkip: pk.pickSkip,
    tabs: byTab,
    weather: weather,
    errors: errors,
    timing: timing,
    took: Date.now() - start,
  };
  const ts = Date.now();
  writeCache_(JSON.stringify(data));
  console.log('cache write ' + (Date.now() - ts) + 'ms');
  Logger.log('refresh 完了 ' + data.took + 'ms, errors: ' + errors.join(' / ') + ' | ' + timing.join(' | '));
}

// ============================================================
// 主なニュース（Yahoo!トピックス）
//   ・主要 / 国内 / 国際 / 経済 / IT / 科学 の「編集部が選んだ 8 本」を集める
//   ・エンタメ / スポーツに載っているものは外す（主要に混ざるため）
//   ・リンク先は pickup ページ（要約だけ）なので、そこから記事本体の URL・写真・媒体名を拾っておく
//   ・一覧から外れた話も 36 時間は残す（その日の主な話を後から読めるように）
// ============================================================
const PICK_TOP = 'top-picks';
const PICK_CATS = ['top-picks', 'domestic', 'world', 'business', 'it', 'science'];
const PICK_SKIP = ['entertainment', 'sports'];
const PICK_KEEP_MS = 36 * 3600000;
const PICK_RESOLVE_MAX = 24;     // 1 回の収集で pickup ページを開く上限（初回は 2〜3 回で揃う）
const PICK_UA = { 'User-Agent': 'Mozilla/5.0 (AIR LAB NEWS; personal RSS reader)' };

function collectPicks_(old, errors) {
  const keep = { picks: (old && old.picks) || [], pickSkip: (old && old.pickSkip) || [] };
  const cats = PICK_CATS.concat(PICK_SKIP);
  let rs;
  try { rs = UrlFetchApp.fetchAll(cats.map(c => ({ url: yt(c), muteHttpExceptions: true, headers: PICK_UA }))); }
  catch (e) { errors.push('主なニュース ' + e); return keep; }

  const now = Date.now();
  const skip = {}; keep.pickSkip.forEach(id => { skip[id] = 1; });
  const prev = {}; keep.picks.forEach(p => { prev[p.id] = p; });
  const live = {};
  cats.forEach((c, i) => {
    const r = rs[i];
    if (r.getResponseCode() !== 200) { errors.push('主なニュース ' + c + ' HTTP ' + r.getResponseCode()); return; }
    let items = [];
    try { items = parseRegex_(r.getContentText('UTF-8')); } catch (e) { errors.push('主なニュース ' + c + ' ' + e); }
    items.forEach((it, j) => {
      const m = String(it.u).match(/pickup\/(\d+)/); if (!m) return;
      const id = m[1];
      if (PICK_SKIP.indexOf(c) >= 0) { skip[id] = 1; return; }
      if (!live[id]) live[id] = { t: it.t, d: it.d, c: c, top: 0, rank: 99 };
      else if (live[id].c === PICK_TOP) live[id].c = c;   // 主要に載っている話の分野（国内・国際…）
      if (c === PICK_TOP) { live[id].top = 1; live[id].rank = j; }
    });
  });
  if (!Object.keys(live).length) return keep;   // 全部取れなかった回は前回のまま

  let out = [];
  const need = [];
  Object.keys(live).forEach(id => {
    if (skip[id]) return;
    const l = live[id], p = prev[id] || {};
    const o = { id: id, t: l.t, d: p.d || l.d, c: l.c, top: l.top, rank: l.rank, live: 1,
                u: p.u || '', i: p.i || '', s: p.s || '', x: p.x || '', h: p.h || '', tries: p.tries || 0 };
    if (!o.u && o.tries < 3) need.push(o);
    out.push(o);
  });
  Object.keys(prev).forEach(id => {
    const p = prev[id];
    if (live[id] || skip[id] || now - p.d > PICK_KEEP_MS) return;
    p.live = 0; p.top = 0; p.rank = 99; out.push(p);
  });

  // pickup ページを開いて、記事本体の URL・写真・媒体名・要約を拾う（主要 → 新しい順）
  need.sort((a, b) => (b.top - a.top) || (a.rank - b.rank) || ((b.d || 0) - (a.d || 0)));
  const todo = need.slice(0, PICK_RESOLVE_MAX);
  for (let i = 0; i < todo.length; i += FETCH_CHUNK) {
    const part = todo.slice(i, i + FETCH_CHUNK);
    let ps = [];
    try { ps = UrlFetchApp.fetchAll(part.map(o => ({ url: 'https://news.yahoo.co.jp/pickup/' + o.id, muteHttpExceptions: true, followRedirects: true, headers: PICK_UA }))); }
    catch (e) { errors.push('主なニュース pickup ' + e); continue; }
    ps.forEach((r, j) => {
      const o = part[j]; o.tries++;
      try { if (r.getResponseCode() === 200) parsePickup_(r.getContentText('UTF-8'), o); } catch (e) {}
    });
  }

  out = out.filter(o => !NOT_NEWS.test(o.t + ' ' + (o.h || '')));
  out.sort((a, b) => (b.live - a.live) || (a.rank - b.rank) || ((b.d || 0) - (a.d || 0)));
  return { picks: out, pickSkip: Object.keys(skip).slice(-400) };
}

// pickup ページから拾う。記事へのリンクは <a href="…/articles/…" data-ual-gotocontent="true"><p>見出し</p><span><span>媒体名</span></span></a>
function parsePickup_(html, o) {
  const meta = name => { const m = html.match(new RegExp('property="og:' + name + '" content="([^"]*)"')); return m ? decode_(m[1]) : ''; };
  const a = html.match(/<a href="(https:\/\/news\.yahoo\.co\.jp\/(?:expert\/)?articles\/[0-9a-f]+)"[^>]*data-ual-gotocontent="true"[^>]*>\s*<p[^>]*>([^<]*)<\/p>(?:\s*<span[^>]*>\s*<span[^>]*>([^<]*)<\/span>)?/);
  if (a) { o.u = a[1]; o.h = decode_(a[2]).trim(); o.s = decode_(a[3] || '').trim().replace(/^テレビ朝日系（ANN）$/, 'テレビ朝日').replace(/^TBS NEWS DIG Powered by JNN$/, 'TBS'); }
  else {
    // pickup が記事そのものへ転送されることがある（専門家の記事など）。そのときは開いたページ自身が記事
    const url = meta('url');
    if (/\/articles\//.test(url)) { o.u = url; o.h = meta('title').replace(/\s*[-–]\s*Yahoo!ニュース.*$/, '').replace(/\([^()]*\)\s*$/, '').trim(); }
  }
  if (o.u && !o.s) o.s = /\/expert\//.test(o.u) ? 'Yahoo!ニュース エキスパート' : 'Yahoo!ニュース';
  const img = meta('image');
  if (img && !/ogp_default/.test(img)) o.i = img;
  let x = meta('description').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  o.x = x.length > SUMMARY_LEN ? x.slice(0, SUMMARY_LEN) + '…' : x;
}

// ============================================================
// フィード解析（RSS2 / Atom / RSS1.0 RDF）
// ============================================================
// 捨てる媒体か。NHK は「NHKニュース」など名前が揺れるので、頭が NHK なら全部捨てる
function dropSrc_(s) {
  return DROP_SOURCES.indexOf(s) >= 0 || /^NHK/i.test(String(s || ''));
}

function parseFeed_(xml) {
  xml = xml.replace(/^\uFEFF/, '').trim();
  if (xml.length > 1500000) throw new Error('too large ' + xml.length);          // 1.5MB超は解析しない（固まる元）
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 2000))) throw new Error('not a feed');   // HTMLのエラーページなど
  // 100本以上ある媒体は先頭 45 本ぶんで切る（解析時間の節約）
  const cut = nthIndex_(xml, /<\/(item|entry)>/g, MAX_PER_FEED + 5);
  if (cut > 0) xml = xml.slice(0, cut);
  // 文字列を直接読む簡易解析のほうが XmlService より 5〜10 倍速いので、まずそっち。取れなければ XmlService
  try { const out = parseRegex_(xml); if (out.length) return out; } catch (e) {}
  return parseXml_(xml);
}

function nthIndex_(s, re, n) {
  let m, i = 0;
  while ((m = re.exec(s))) { if (++i === n) return m.index + m[0].length; }
  return -1;
}

function parseXml_(xml) {
  const doc = XmlService.parse(xml);
  const root = doc.getRootElement();
  const name = root.getName();
  const ns = root.getNamespace();
  let entries = [];
  let isAtom = false;
  if (name === 'rss') {
    const ch = root.getChild('channel');
    entries = ch ? ch.getChildren('item') : [];
  } else if (name === 'feed') {
    isAtom = true;
    entries = root.getChildren('entry', ns);
  } else if (name === 'RDF') {
    const rss1 = XmlService.getNamespace('http://purl.org/rss/1.0/');
    entries = root.getChildren('item', rss1);
  } else {
    throw new Error('unknown feed type ' + name);
  }
  const out = [];
  entries.forEach(el => {
    const it = { t: '', u: '', d: 0, i: '', x: '', s: '' };
    const kids = el.getChildren();
    let content = '';
    kids.forEach(k => {
      const n = k.getName();
      const v = (k.getText() || '').trim();
      if (n === 'title') it.t = v;
      else if (n === 'link') {
        if (isAtom) {
          const rel = k.getAttribute('rel') ? k.getAttribute('rel').getValue() : 'alternate';
          const href = k.getAttribute('href') ? k.getAttribute('href').getValue() : '';
          if (rel === 'alternate' && href && !it.u) it.u = href;
        } else if (v && !it.u) it.u = v;
      }
      else if (n === 'pubDate' || n === 'date' || n === 'published' || n === 'updated' || n === 'issued') {
        if (!it.d) it.d = parseDate_(v);
      }
      else if (n === 'description' || n === 'summary') { if (!it.x) it.x = v; }
      else if (n === 'encoded' || n === 'content') { content = content || v; }
      else if (n === 'source') { if (v) it.s = v; }
      else if (n === 'enclosure' || n === 'content' || n === 'thumbnail') {
        const a = k.getAttribute('url');
        const type = k.getAttribute('type') ? k.getAttribute('type').getValue() : '';
        if (a && (!type || /image/.test(type)) && !it.i) it.i = a.getValue();
      }
    });
    if (!it.i) { const mc = el.getChildren().find(k => (k.getName() === 'content' || k.getName() === 'thumbnail') && k.getAttribute('url')); if (mc) it.i = mc.getAttribute('url').getValue(); }
    if (!it.u && !isAtom) { const g = el.getChild('guid'); if (g && /^https?:/.test(g.getText())) it.u = g.getText().trim(); }
    finishItem_(it, content);
    out.push(it);
  });
  return out;
}

function parseRegex_(xml) {
  const out = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || [];
  blocks.forEach(b => {
    const it = { t: tag_(b, 'title'), u: '', d: 0, i: '', x: '', s: '' };
    const l = b.match(/<link[^>]*href="([^"]+)"/) || b.match(/<link[^>]*>([^<]+)<\/link>/);
    it.u = l ? decode_(l[1].trim()) : '';   // GIGAZINE は「-」を「&#45;」で書いてくる。そのままだと # から先が切れて別の記事が開く
    it.d = parseDate_(tag_(b, 'pubDate') || tag_(b, 'dc:date') || tag_(b, 'published') || tag_(b, 'updated'));
    it.x = tag_(b, 'description') || tag_(b, 'summary');
    it.s = tag_(b, 'source');
    const img = b.match(/<(?:enclosure|media:content|media:thumbnail)[^>]*url="([^"]+)"/);
    if (img) it.i = decode_(img[1]);
    if (!it.i) { const im = tag_(b, 'image'); if (/^https?:\/\//.test(im)) it.i = im; }   // Yahoo!ニュースは <image> に写真の URL
    finishItem_(it, tag_(b, 'content:encoded') || tag_(b, 'content'));
    out.push(it);
  });
  return out;
}

function tag_(b, name) {
  const m = b.match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)<\\/' + name + '>'));
  if (!m) return '';
  return decode_(m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')).trim();
}

// DELISH KITCHEN の記事一覧（RSSが無いのでページから拾う）
//   カードの中身: <img alt=タイトル> / <p class="text-h3">タイトル</p> / <div class="description">要約</div>
function parseDelish_(html) {
  const out = [];
  const seen = {};
  const re = /href="(\/articles\/(\d+))"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < 30) {
    const url = 'https://delishkitchen.tv' + m[1];
    if (seen[url]) continue;
    const card = m[3];
    const h = card.match(/class="text-h3"[^>]*>([\s\S]*?)<\/p>/) || card.match(/<img[^>]*alt="([^"]+)"/);
    const title = h ? stripHtml_(h[1]) : '';
    if (!title || title.length < 4) continue;
    const dm = card.match(/class="description[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    let x = dm ? stripHtml_(dm[1]) : '';
    if (x.length > SUMMARY_LEN) x = x.slice(0, SUMMARY_LEN) + '…';
    seen[url] = 1;
    // 画像は遅延読み込みで src が "//:0" のことがあるので data-src / srcset も見る
    const im = card.match(/<img[^>]*(?:data-src|src)="(https?:[^"\s]+)"/) || card.match(/srcset="(https?:[^"\s]+)/);
    const img = im ? decode_(im[1]) : '';
    out.push({ t: title, u: url, d: Date.now() - out.length * 3600000, i: img, x: x, s: '' });
  }
  return out;
}

function finishItem_(it, content) {
  // Googleニュースの「タイトル - 媒体名」を分解
  const gm = it.t.match(/^(.*)\s[-–]\s([^-–]{1,30})$/);
  if (gm && /news\.google\.com/.test(it.u)) { it.t = gm[1].trim(); it.s = it.s || gm[2].trim(); }
  // Yahoo!ニュースの「タイトル(媒体名)」を分解。「(テレビ朝日系（ANN）)」のように全角かっこを含むことがある
  if (/news\.yahoo\.co\.jp\/(expert\/)?articles\//.test(it.u)) {
    it.u = it.u.replace(/\?source=rss$/, '');
    const ym = it.t.match(/^(.*\S)\s*\(([^()]{1,30})\)\s*$/);
    if (ym) { it.t = ym[1].trim(); it.s = it.s || ym[2].trim(); }
    it.s = String(it.s).replace(/^テレビ朝日系（ANN）$/, 'テレビ朝日').replace(/^FNNプライムオンライン（フジテレビ系）$/, 'FNN');
  }
  it.t = decode_(it.t).replace(/\s+/g, ' ').replace(/\s*[：:]\s*時事ドットコム$/, '').trim();
  if (/(^|\.)nnn\.co\.jp$/i.test(it.s)) it.s = '日本海新聞';   // 媒体名がドメインで来る日本海新聞（DROP_SOURCES で捨てる）
  if (/^[\w.-]+\.[a-z]{2,}$/i.test(it.s)) it.s = '';        // 媒体名がドメインだけなら捨てて feed 名を使う
  it.s = String(it.s).split(/\s*[|｜]\s*/)[0].trim().slice(0, 24);   // 「A | B | C」みたいに長い媒体名は最初だけ
  if (!it.i) { const im = (it.x + content).match(/<img[^>]*src="(https?:[^"]+)"/i); if (im) it.i = im[1]; }
  let x = stripHtml_(it.x || content || '');
  if (/news\.google\.com/.test(it.u)) x = '';       // Googleニュースの要約はリンク羅列なので捨てる
  if (x && it.t && x.indexOf(it.t.slice(0, 20)) === 0) x = x.slice(it.t.length).trim();
  it.x = x.length > SUMMARY_LEN ? x.slice(0, SUMMARY_LEN) + '…' : x;
  if (!it.d) it.d = Date.now();
}

function stripHtml_(s) {
  return decode_(String(s).replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function decode_(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function parseDate_(s) {
  if (!s) return 0;
  const d = new Date(s);
  if (!isNaN(d)) return d.getTime();
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return new Date(m[1], m[2] - 1, m[3], m[4], m[5]).getTime();
  return 0;
}

// まとめサイト経由の同じ記事を1本にするための題名の正規化。
// 「…（BSS山陰放送）」「… | BSSニュース | BSS山陰放送 (1ページ)」「…（2026年10月11日掲載）」のような、後ろに付く媒体名・掲載日・ページを落としてから比べる
function normTitle_(t) {
  let s = String(t).normalize('NFKC');   // 全角の数字・英字を半角にそろえる（「２校」と「2校」が別の記事に見えていた）
  const p = s.search(/\s*[|｜]/);
  if (p >= 12) s = s.slice(0, p);
  for (let i = 0; i < 3; i++) s = s.replace(/\s*[（(][^（）()]{0,24}(放送|テレビ|新聞|通信|ニュース|NEWS|掲載|ページ)[^（）()]{0,12}[）)]\s*$/i, '');
  return s.toLowerCase().replace(/[\s　、。・「」『』（）()【】\[\]!?！？:：=＝\-–—~〜…]/g, '').slice(0, 40);
}

// 同じ記事が複数あるとき、元の媒体のものを残す（まとめサイト経由は後回し）
const AGG_SOURCES = ['Yahoo!ニュース', 'ｄメニューニュース', 'dメニューニュース', 'Infoseek', 'ライブドアニュース', 'gooニュース', 'goo ニュース', 'MSN', 'エキサイトニュース', 'ニフティニュース'];
function aggRank_(s) { return AGG_SOURCES.indexOf(s) >= 0 ? 1 : 0; }

// 題名を 2 文字ずつに切った集合と、その重なりぐあい（0〜1）
function grams_(k) { const g = {}; let n = 0; for (let i = 0; i < k.length - 1; i++) { const b = k.substr(i, 2); if (!g[b]) { g[b] = 1; n++; } } return { g: g, n: n }; }
function simGrams_(a, b) { if (a.n < 8 || b.n < 8) return 0; let c = 0; for (const x in a.g) if (b.g[x]) c++; return c / Math.min(a.n, b.n); }

// 同じ記事か。題名が同じか、片方の題名の後ろに何か足しただけ（「…（テレビ朝日系（ANN））」「…（Jタウンネット）」など）なら同じとみなす
function sameStory_(keys, k) {
  for (let i = 0; i < keys.length; i++) {
    const p = keys[i];
    if (p === k) return true;
    const a = p.length < k.length ? p : k, b = p.length < k.length ? k : p;
    if (a.length >= 12 && b.indexOf(a) === 0) return true;
  }
  return false;
}

// ============================================================
// 天気
// ============================================================
function fetchWeather_(prev) {
  const w = {};
  const get = url => UrlFetchApp.fetch(url, { muteHttpExceptions: true }).getContentText();
  const num = v => { const x = parseInt(v, 10); return isNaN(x) ? null : x; };
  const dayOf = t => String(t).slice(0, 10);

  // 3 日分の天気・降水確率・最高/最低（予報 JSON）
  try {
    const j = JSON.parse(get(JMA_FORECAST_URL));
    const short = j[0], week = j[1];
    const pick = (ts, code) => ts.areas.filter(a => a.area.code === code)[0] || ts.areas[0];
    const wx = short.timeSeries[0], area = pick(wx, JMA_AREA);
    const days = wx.timeDefines.map((t, i) => ({ date: dayOf(t), code: jmaToWmo_(area.weatherCodes[i]),
                                                  jma: area.weatherCodes[i], max: null, min: null, pop: null }));
    const find = t => days.filter(d => d.date === dayOf(t))[0];
    // 降水確率は 6 時間ごと → その日の最大
    const pops = short.timeSeries[1], parea = pick(pops, JMA_AREA);
    pops.timeDefines.forEach((t, i) => { const d = find(t), v = num(parea.pops[i]);
      if (d && v != null) d.pop = d.pop == null ? v : Math.max(d.pop, v); });
    // 気温は 00 時の値が最低、09 時の値が最高
    const temps = short.timeSeries[2], tarea = pick(temps, JMA_TEMP_POINT);
    temps.timeDefines.forEach((t, i) => { const d = find(t), v = num(tarea.temps[i]);
      if (!d || v == null) return; if (String(t).slice(11, 13) === '00') d.min = v; else d.max = v; });
    // 足りない日は週間予報で埋める
    const wt = week.timeSeries[1], warea = pick(wt, JMA_TEMP_POINT);
    wt.timeDefines.forEach((t, i) => { const d = find(t); if (!d) return;
      if (d.max == null) d.max = num(warea.tempsMax[i]); if (d.min == null) d.min = num(warea.tempsMin[i]); });
    const wp = week.timeSeries[0], wparea = wp.areas[0];
    wp.timeDefines.forEach((t, i) => { const d = find(t); if (d && d.pop == null) d.pop = num(wparea.pops[i]); });
    w.days = days.slice(0, 3);
    w.issued = short.reportDatetime;
  } catch (e) { w.error = 'forecast ' + String(e); console.log('weather error', w.error); }

  // いまの気温（倉吉アメダス、10 分ごと）。ファイルは 3 時間ごとに分かれている
  try {
    const m = get(JMA_AMEDAS_LATEST).trim().match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/);
    const h3 = ('0' + Math.floor(parseInt(m[4], 10) / 3) * 3).slice(-2);
    const pt = JSON.parse(get(JMA_AMEDAS_POINT + m[1] + m[2] + m[3] + '_' + h3 + '.json'));
    const keys = Object.keys(pt).sort(), last = pt[keys[keys.length - 1]];
    w.now = { temp: Math.round(last.temp[0]), code: w.days && w.days[0] ? w.days[0].code : 3 };
    w.at = keys[keys.length - 1].replace(/^\d{8}(\d\d)(\d\d)\d\d$/, '$1:$2');     // 観測時刻 HH:MM
    // 今日の最高/最低が予報に無い（夕方以降は消える）ときは、倉吉の実測を入れる
    if (w.days && w.days[0]) {
      if (w.days[0].max == null && last.maxTemp) w.days[0].max = Math.round(last.maxTemp[0]);
      if (w.days[0].min == null && last.minTemp) w.days[0].min = Math.round(last.minTemp[0]);
    }
  } catch (e) { w.error = (w.error ? w.error + ' / ' : '') + 'amedas ' + String(e); console.log('weather error', w.error); }

  // 取れなかったぶんは前回の値を残す（空にすると画面から天気が消える）
  if (prev) {
    if (!w.days && prev.days) { w.days = prev.days; w.stale = true; }
    if (!w.now && prev.now) { w.now = prev.now; w.at = prev.at; w.stale = true; }
  }

  try {
    const o = JSON.parse(get(JMA_OVERVIEW_URL));
    w.text = String(o.text || '').replace(/\s+/g, ' ').slice(0, 160);
  } catch (e) {}
  return w;
}

// 気象庁の天気コード（3 桁）を、画面の絵文字表（Open-Meteo の WMO コード）に読み替える。
// 頭の 1 桁が 1=晴 2=曇 3=雨 4=雪。細かい組み合わせは代表的なものだけ拾う
function jmaToWmo_(c) {
  const n = parseInt(c, 10), k = String(c).charAt(0);
  const has = list => list.indexOf(n) >= 0;
  if (has([119, 125, 140, 219, 240, 350])) return 95;                                  // 雷
  if (has([130, 131, 132])) return 45;                                                 // 霧
  if (k === '4') return has([405, 406, 407]) ? 75 : 71;                                // 雪
  if (k === '3') {
    if (has([303, 304, 309, 317, 318, 319, 320, 321, 322, 340, 361, 371])) return 71;  // 雨まじりの雪
    if (has([306, 308])) return 65;                                                    // 大雨・暴風雨
    if (n === 301) return 80;                                                          // 雨時々晴
    return n === 300 ? 63 : 61;
  }
  if (k === '2') {
    if (has([204, 205, 216, 217, 218, 250, 260, 270, 281])) return 71;
    if (has([202, 203, 206, 207, 208, 209, 212, 213, 214, 215,
             220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231])) return 61;
    if (has([201, 210, 211])) return 2;                                                // 曇時々晴・曇のち晴
    return 3;
  }
  if (k === '1') {
    if (has([104, 105, 115, 116, 117, 160, 170, 181])) return 71;
    if (has([102, 103, 106, 107, 108, 112, 113, 114, 118, 120, 121, 122, 123, 126, 127, 128])) return 80;
    if (has([110, 111])) return 2;                                                     // 晴のち曇
    return n === 100 ? 0 : 1;
  }
  return 3;
}

// ============================================================
// キャッシュ（Driveの1ファイル）
// ============================================================
function getDataFile_() {
  // 毎回 Drive を名前で検索すると遅い（数十秒かかることがある）ので、ファイルIDを覚えておいて直接開く
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DATA_FILE_ID');
  if (id) { try { return DriveApp.getFileById(id); } catch (e) {} }
  const files = DriveApp.getFilesByName(DATA_FILE);
  const f = files.hasNext() ? files.next() : DriveApp.createFile(DATA_FILE, '', MimeType.PLAIN_TEXT);
  props.setProperty('DATA_FILE_ID', f.getId());
  return f;
}
function readCache_() {
  const f = getDataFile_();
  const s = f.getBlob().getDataAsString('UTF-8');
  return s && s.length > 2 ? s : null;
}
function writeCache_(s) {
  getDataFile_().setContent(s);
}
