# 首批语料范围与许可状态

## 2026-12-06 八位指定艺人歌词文件

本批范围为马思唯、MULA SAKEE、Asen、Vinz-T、艾热 AIR、GALI、Top Barry、Rapeter 的网易云可查询曲目。用户取消了粉丝数筛选。八位艺人目录均翻到末页，逐页条目数与平台返回总数一致。1,648 条艺人目录记录合并到 1,611 个网易云录音 ID。

使用用户提供的下载器提交 `ccbd18ffa1637b633e3039cc978604ee278fd4c4` 请求原文及可用的逐字歌词。1,549 条录音返回正文，62 条复查后仍无可用正文，其中 42 条所属作品已有其他录音提供正文。按歌词正文、曲名和艺人署名合并版本后，核验了 1,402 个 UTF-8 LRC 文件及其正文哈希。程序优先保留正式版，正式版缺正文时保留可用版本。合作曲全局只保存一份，艺人覆盖表允许同一合作曲计入多位艺人。

| 艺人 | 网易云目录录音 | 对应已保存作品 |
| --- | ---: | ---: |
| 马思唯 | 318 | 281 |
| MULA SAKEE | 152 | 146 |
| Asen | 167 | 162 |
| Vinz-T | 105 | 93 |
| 艾热 AIR | 296 | 215 |
| GALI | 218 | 196 |
| Top Barry | 242 | 213 |
| Rapeter | 150 | 132 |

[歌词目录](../private/netease-eight/lyrics) · [曲目及来源清单](../private/netease-eight/manifest.json)。清单中的 `works_without_lyrics` 列出 20 首各版本均无可用正文的作品。作品合并依赖平台元数据和正文相似度，异名且正文差异较大的版本可能需要人工核对。

2026-12-07 已逐首校验并将 1,402 首导入独立本地 SQLite 检索库，索引覆盖 1,402 首。两首缺少发行年份的作品保留为空。[RAG 语料库](../private/netease-eight/rag.sqlite) · [构建与检索说明](../lyrics-engine/README.md#八位指定艺人的网易云语料库)

以下保留此前的 500 首批次与原入库验收记录。

用户指定网易云音乐为歌词来源，范围扩大至可检索、网易云粉丝严格超过 300,000 的中文说唱艺人。网易云正文入库 0 首。官方服务条款第 8.5 条限制复制客户端与服务器交互数据，第 10 条限制未经授权复制平台提供的内容。实际核对的公开歌曲页返回曲名、艺人和专辑，初始 HTML 中的歌词区为空。[网易云服务条款](https://st.music.163.com/official-terms/service) · [核对的歌曲页](https://music.163.com/song?id=1426032483)

## 2026-12-06 网易云 500 首批次

状态 `BLOCKED`。目标为至少 500 首有歌词正文、经作品级去重的中文说唱作品，艺人的网易云粉丝数须严格大于 300,000。本批新增 0 首，网易云正文累计 0 首，距本批目标差 500 首。没有找到可用于本批的网易云授权歌词接口或导出，未启动批量采集。既有 20 首 LRCLIB 样本单列。

2026-12-06 使用用户提供的下载器原版提交 `ccbd18ffa1637b633e3039cc978604ee278fd4c4` 实测 Vinz-T《杨过》（网易云单曲 ID `2720020607`）。工具以原文模式退出 0，成功落盘 1 个 LRC 文件。复核文件为 UTF-8、3,428 字节，去除头部和时间戳后有 72 行非空内容。文件保存在 Git 忽略的 `private/netease-test/github-tool-attempt-1/`。Vinz-T 的网易云粉丝数仍未核实，正式语料库保持网易云 0 首。[网易云歌曲页](https://music.163.com/song?id=2720020607)

网易官方 `ncm-cli` 文档要求先入驻开放平台并配置应用 ID 和私钥。项目目前没有可用的接入配置，也未核实歌词批量获取及本地保存权限。[网易官方 CLI 文档](https://github.com/NetEase/skills#前置条件)

用户提供的开源下载器通过网易云内部 WeAPI 取歌词，关键词检索只取第一条歌曲，专辑或歌单模式也没有艺人粉丝数校验和作品版本合并。项目实现了独立的本地授权 LRC/TXT 导入。同批优先正式版，无正式版时可保留一版有正文的替代录音，跨批保留已收录版。同曲异名或不同合作署名时需要清单提供统一作品标识。[下载器源码](https://github.com/ADguyCN990/163LyricsDownloadToolsInTerminal/blob/main/lyric_cli.py) · [阶段契约](../tasks/L1-NETEASE-IMPORT.md)

已检索网易官方开放平台、Musixmatch 授权接口和 LyricFind Corpus。Musixmatch 属于独立授权渠道，公开 SDK 面向应用集成，未确认本项目本地语料用途。LyricFind Corpus 提供词袋数据，缺少逐首完整正文。尚无符合本轮网易云来源和正文入库条件的现成授权数据。[Musixmatch SDK](https://github.com/musixmatch/musixmatch-sdk) · [LyricFind Corpus](https://smcnus.org/lyrics/)

Master 以 SQLite 只读模式检查 `private/corpus.sqlite`。`PRAGMA quick_check` 返回 `ok`，`songs` 的 20 条记录均有正文、内容哈希各异，并与 `lyric_index` 的哈希匹配。20 条来源皆为 `lrclib.net`，正文质量状态均为 `needs_review`。按来源域名核对，网易云歌词正文为 0 首。

2026-12-06 核对的公开粉丝记录如下。记录用于初筛，实际入库前需核对网易云艺人 ID、当前粉丝数及作品与艺人的对应关系。

| 艺人 | 网易云粉丝历史记录 | 来源 |
| --- | --- | --- |
| 艾热 AIR | 2024 年达成 100 万粉丝 | [网易云音乐公告](https://www.sina.cn/news/detail/5026423696525022.html) |
| 艾志恒 Asen | 2026 年达成 100 万粉丝 | [周年里程碑报道](https://www.digitaling.com/articles/1491951.html) |
| GALI | 2026 年达成 100 万粉丝 | [周年里程碑报道](https://www.digitaling.com/articles/1491951.html) |
| 马思唯 | 2026-10-07 报道约 428.2 万 | [公开报道](https://sina.cn/news/detail/5351430551765941.html) |
| Rapeter | 公开报道约 91 万 | [公开报道](https://www.sina.cn/news/detail/5265278318421407.html) |
| Top Barry | 同篇公开报道约 67 万 | [公开报道](https://www.sina.cn/news/detail/5265278318421407.html) |
| MULA SAKEE | 未核实 | — |
| Vinz-T | 未核实 | — |

扩展候选来自[网易云中文说唱榜](https://music.163.com/discover/toplist?id=991319590)和带日期的粉丝记录。下列人数用于历史初筛，当前粉丝数仍待核实。

| 记录日期 | 新增候选及网易云粉丝历史记录 |
| --- | --- |
| 2024-04-23 | Spylent、万妮达达成 100 万。[周年里程碑报道](https://news.sina.cn/sx/2024-04-23/detail-inasuuwe8196652.d.html?wm=3049_0015) |
| 2025-04-23 | KnowKnow 超过 100 万。[周年里程碑报道](https://www.3elife.net/Art/internet/202504/24/101918.html) |
| 2026-02-11 | 罗言 130 万、kkluv 96 万、那奇沃夫 95 万、连麻 83 万、THOME 81 万、SASI 69 万、Mac Ova Seas 66 万。[公开报道](https://www.sina.cn/news/detail/5265278318421407.html) |
| 2026-07-12 | 加木 147 万。[公开报道](https://sina.cn/news/detail/5319876814310548.html) |
| 2026-10-07 | 法老 520.1 万、姜云升 372.1 万、Jony J 369.3 万、Tizzy T 281.6 万、乃万 245.5 万、沙一汀 243.2 万、Capper 201.6 万。[公开盘点](https://sina.cn/news/detail/5351430551765941.html) |

已从网易云公开歌曲页核对最初八位艺人的 ID。公开艺人页未返回可复核的粉丝数。

| 艺人 | 网易云艺人 ID | 核验来源 |
| --- | ---: | --- |
| 马思唯 | 1132392 | [网易云歌曲页](https://music.163.com/song?id=1426032483) |
| 艾热 AIR | 1203045 | [网易云歌曲页](https://music.163.com/song?id=1296583188) |
| 艾志恒 Asen | 12198387 | [网易云歌曲页](https://music.163.com/song?id=2045332156) |
| GALI | 12127362 | [网易云歌曲页](https://music.163.com/song?id=2740858325) |
| Rapeter | 12563131 | [网易云歌曲页](https://music.163.com/song?id=3448738711) |
| Top Barry | 49141872 | [网易云歌曲页](https://music.163.com/song?id=3451960391) |
| MULA SAKEE | 14925064 | [网易云歌曲页](https://music.163.com/song?id=3456676436) |
| Vinz-T | 12371041 | [网易云歌曲页](https://music.163.com/song?id=3454732354) |

扩展候选已核对万妮达 12001060、THOME 12110173、Capper 12193174、法老 865007、KnowKnow 27868624。[万妮达、THOME](https://music.163.com/song?id=2045332156) · [Capper](https://music.163.com/song?id=3448738711) · [法老、KnowKnow](https://music.163.com/song?id=3455152541)

取得覆盖批量获取和本地语料库用途的授权歌词接口或导出后，复核粉丝证据，使用现有 JSONL 导入器分批入库，并核对带正文的唯一作品、可用权利及索引数量。

前一轮按艺人口头许可，通过 LRCLIB 官方 API 试采 20 首，登记非商用本地存储和检索。Apple Music 等发行记录用于核对歌名、版本和年份。这批数据作为已有的检索验证样本，计入网易云目标的数量为 0。正文、许可策略及从实际数据库导出的逐首清单位于项目的 `private/`。

| 歌手 | 目录线索 | 许可状态 |
|---|---|---|
| 马思唯 | [Apple Music 代表作](https://music.apple.com/cn/playlist/%E9%A9%AC%E6%80%9D%E5%94%AF%E4%BB%A3%E8%A1%A8%E4%BD%9C/pl.584f81ccdf70406d9d598ba95e13b242) | 本地使用 |
| MULA SAKEE | [Apple Music 代表作](https://music.apple.com/cn/playlist/mula-sakee%E4%BB%A3%E8%A1%A8%E4%BD%9C/pl.8ae609b825ea4c7a87e2124c3d285fe1) | 本地使用 |
| Asen | [Apple Music 嘻哈代表作目录](https://music.apple.com/cn/room/6737419216) | 本地使用 |
| Vinz-T | [节目方艺人页](https://www.iq.com/actor-info/vinz-t-8668705504012305?lang=en_us) | 本地使用 |
| 艾热 | [Apple Music 代表作](https://music.apple.com/cn/playlist/air-essentials/pl.b77fbe543b844c87a3ab92d757dcab1f) | 本地使用 |
| GALI | [Apple Music 代表作](https://music.apple.com/us/playlist/gali%E4%BB%A3%E8%A1%A8%E4%BD%9C/pl.b61bebde7d8a4f2d9f40cf669741016a?l=zh-Hans-CN) | 本地使用 |
| Top Barry | [TIDAL 艺人目录](https://tidal.com/artist/top-barry/37932132) | 本地使用 |
| Rapeter | [Apple Music 艺人目录](https://music.apple.com/mw/artist/rapeter/1819307964) | 本地使用 |

LRCLIB 清单重跑时 20 首全部判为已收录，20 首均已建立本地索引并待人工核对正文。当前可以检索关键词、韵脚及用规则识别的语言特征。实测「兄弟」命中《HALLOWEEN FREESTYLE》《Boarding》《70%》。唯一一次 FoxCoding 试跑使用自编题，未使用这批歌词或衍生特征。[LRCLIB API](https://lrclib.net/docs)

补充 4 首发行证据。GALI《70%》2019 年、Mula Sakee《MAD MAD》2024 年、Mula Sakee 与 Asen《HALLOWEEN FREESTYLE》2023 年、Top Barry 与 Rapeter《DD backseat》2026 年。[70%](https://music.apple.com/us/album/70-single/1526792143) · [MAD MAD](https://music.apple.com/us/song/1762761286) · [HALLOWEEN FREESTYLE](https://music.apple.com/us/music-video/halloween-freestyle/1679598022) · [DD backseat](https://music.apple.com/us/song/1887218730)
