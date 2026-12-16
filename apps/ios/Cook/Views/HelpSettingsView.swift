import YunleFeedback
import SwiftUI
import YunleSupportUI

struct HelpSettingsView: View {
    @State private var openedAt = Date()
    @State private var showingSupport = false
    var body: some View {
        List {
            Section {
                if FeedbackClient.releaseBuild {
                    NavigationLink {
                        YunleFeedbackView(YunleSupport.configure(product: "cook", appName: "云食册")!) {
                            FeedbackDiagnostics(
                                version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
                                build: Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "",
                                events: [.init(code: "help.opened", time: Int64(openedAt.timeIntervalSince1970 * 1000))],
                                allowed: ["help.opened"]
                            )
                        }
                    } label: {
                        SupportMenuLabel("应用故障", icon: .system("exclamationmark.bubble"),
                                         detail: .subtitle("报告闪退、卡顿或其他使用问题"))
                    }
                    .supportMenuRow()
                    .accessibilityIdentifier("help.appIssue")
                }
                NavigationLink { AppFeedbackView() } label: {
                    SupportMenuLabel("意见反馈", icon: .system("bubble.left.and.bubble.right"),
                                     detail: .subtitle("提交功能建议、点菜或补充联系方式"))
                }
                .supportMenuRow()
                .accessibilityIdentifier("help.feedback")
                NavigationLink { AppFeedbackView(purpose: .contribution) } label: {
                    SupportMenuLabel("菜谱投稿", icon: .system("text.book.closed"),
                                     detail: .subtitle("分享好菜和做法链接"))
                }
                .supportMenuRow()
                .accessibilityIdentifier("help.contribution")
            }
            Section {
                externalLink("微信客服", subtitle: "通过微信联系云乐坊客服", icon: .brand(.wechat),
                             url: AppLinks.shared.wecomKf.absoluteString,
                             accessibilityHint: "打开微信客服页面")
                    .accessibilityIdentifier("help.wechatSupport")
                Button { showingSupport = true } label: {
                    SupportMenuLabel("支持中心", icon: .system("questionmark.circle"),
                                     detail: .subtitle("查看帮助、在线反馈与工单"))
                }
                .supportMenuRow()
                    .accessibilityIdentifier("help.support")
                externalLink("需求墙", subtitle: "查看建议、投票与进度", icon: .system("lightbulb"),
                             url: "https://support.yunle.fun/feedback?product=cook")
                    .accessibilityIdentifier("help.requests")
            }
            Section {
                externalLink("App Store 评价", subtitle: "分享你使用云食册的体验", icon: .system("star.bubble"),
                             url: "https://apps.apple.com/app/id6824589542?action=write-review",
                             accessibilityHint: "打开 App Store 撰写评价")
                    .accessibilityIdentifier("help.appStoreReview")
            }
            if FeedbackClient.releaseBuild { IncidentConsentSection() }
        }
        .sheet(isPresented: $showingSupport) {
            SupportBrowser(configuration: SupportConfiguration(productID: "cook", appName: "云食册"), destination: .help)
        }
        .navigationTitle("帮助与反馈")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func externalLink(_ title: String, subtitle: String, icon: SupportMenuIcon, url: String,
                              accessibilityHint: String = "在浏览器中打开") -> some View {
        Link(destination: URL(string: url)!) {
            SupportMenuLabel(title, icon: icon, detail: .subtitle(subtitle), external: true)
        }
        .buttonStyle(.plain)
        .supportMenuRow()
        .accessibilityHint(accessibilityHint)
    }
}

#Preview("帮助与反馈 · 浅色") {
    NavigationStack { HelpSettingsView() }
        .preferredColorScheme(.light)
}

#Preview("帮助与反馈 · 深色") {
    NavigationStack { HelpSettingsView() }
        .preferredColorScheme(.dark)
}

#Preview("帮助与反馈 · 大字体") {
    NavigationStack { HelpSettingsView() }
        .environment(\.dynamicTypeSize, .accessibility5)
}
