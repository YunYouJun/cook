import sharedLinks from '../../../../packages/shared/links.json'

export const appStoreId = sharedLinks.appStoreId

export const links = {
  cook: 'https://cook.yunyoujun.cn',
  legacyCook: 'https://v1.cook.yunyoujun.cn',
  appStore: `https://apps.apple.com/cn/app/id${appStoreId}`,
  iosBetaGuide: 'https://cook.yunle.fun/guide/ios-beta',
  feedbackGuide: 'https://cook.yunle.fun/guide/ios-beta#feedback',

  /**
   * 应用内反馈提交失败时的可选邮件兜底
   */
  supportEmail: 'kf@yunle.fun',
  /**
   * 私密反馈与公开需求墙
   */
  feedback: 'https://support.yunle.fun/contact?product=cook&source=cook-web&intent=feedback',
  support: 'https://support.yunle.fun/?product=cook',
  feedbackBoard: 'https://support.yunle.fun/feedback?product=cook',
  githubIssue: 'https://github.com/YunYouJun/cook/issues',
  githubDiscussions: 'https://github.com/YunYouJun/cook/discussions',

  /**
   * changelog
   */
  changelog: 'https://docs.yunyoujun.cn/projects/cook/changelog',
  releaseNotes: 'https://github.com/YunYouJun/cook/releases',

  /**
   * 企业微信 云乐坊 kf
   */
  wecomKf: sharedLinks.wecomKf,

  /**
   * author
   */
  yyj: {
    bilibili: 'https://space.bilibili.com/1579790',
    bilibiliOpus: 'https://www.bilibili.com/opus/649847454294868008',
    github: 'https://github.com/YunYouJun',
    blog: 'https://www.yunyoujun.cn',

    mp: 'https://mp.weixin.qq.com/s/Qdx76v1d0EwRLuX_rYtHFw',
    /**
     * 关于食用手册的前世今生与未来
     */
    mpArticle: 'https://mp.weixin.qq.com/s/Qdx76v1d0EwRLuX_rYtHFw',
  },
}
