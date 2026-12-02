<script setup lang="ts">
import { cookDocumentHead, links, publicPages } from '~/constants'

useHead(cookDocumentHead(publicPages.help))
</script>

<template>
  <ion-page>
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-back-button default-href="/my" />
        </ion-buttons>
        <ion-title>帮助</ion-title>
      </ion-toolbar>
    </ion-header>

    <ion-content class="w-full">
      <div class="mx-auto max-w-md w-full rounded-2xl p-2" text-left>
        <FAQItem title="未来计划？">
          计划增加新功能，如自定义菜谱，与使用其他用户分享的菜谱。
        </FAQItem>

        <FAQItem title="什么是模式？">
          <ul>
            <li><b>模糊匹配</b>：展示所有含当前选中任意食材的菜谱</li>
            <li><b>精准匹配</b>：展示所有含当前选中所有食材的菜谱</li>
            <li><b>生存模式</b>：展示当前选中食材即可制作的所有菜谱</li>
          </ul>
        </FAQItem>

        <FAQItem title="可以直接说一句话找菜吗？">
          可以。在做菜页顶部的输入框里输入一句话，按回车即可，比如：
          <ul>
            <li>冰箱里有白菜和两个蛋，不要辣，简单点</li>
            <li>想吃牛肉，洋葱不要，用电饭煲</li>
          </ul>
          能听懂食材、忌口（不要、不吃、过敏）、不辣、难度（简单、快手、硬菜）、做法（炒、煲汤、蒸）和厨具。
          识别结果会合进当前的选择，输入框下方会说明按什么筛选；识别在本地完成，不会上传你输入的内容。
        </FAQItem>

        <FAQItem title="网页版会接入 AI 模型吗？">
          <AiAvailabilityNotice />
        </FAQItem>

        <FAQItem title="如何快速清空所选食材和工具?">
          <div inline-flex items-center justify-center>
            点击顶部 <div i-mdi-pot-steam-outline mx-1 inline-block /> 图标即可。
          </div>
        </FAQItem>

        <FAQItem title="是否有微信小程序?">
          因不可抗力（小程序因跳转 B 站视频而被判定为导流违规）下架。
          将不再提供小程序版本。
          <br>
          <br>
          搜索微信公众号<b>「云游君」</b>并发送<b>「做菜」</b>，也可以快速找到本网站。
        </FAQItem>

        <FAQItem title="是否有 APP?">
          iPhone 或 iPad 用户可以<a :href="links.appStore" target="_blank" rel="noopener noreferrer">在 App Store 下载云食册</a>。
          使用中遇到问题，可以<a :href="links.feedbackGuide" target="_blank" rel="noopener noreferrer">进群反馈</a>。
        </FAQItem>

        <FAQItem title="未来是否会收费？">
          该项目将以免费开源的形式运营。
          <br>
          您可以考虑赞助本项目，以支持我们的开发。
          我会将其投入在周边的服务器、域名、CDN 等费用上。
          <ul mt-1>
            <li>
              <a href="https://afdian.net/a/yunyoujun" target="_blank">爱发电赞助</a>
            </li>
            <li>
              <a href="https://sponsors.yunyoujun.cn/" target="_blank">我要直接打钱！</a>
            </li>
          </ul>
        </FAQItem>

        <FAQItem title="页面无法点击、资源加载失败？">
          <blockquote>
            试试「无痕模式」是否正常？
          </blockquote>
          <br>
          <ol>
            <li>
              <b>清除 Cookie</b>
              <ol>
                <li>
                  点击浏览器网址前方的 🔒 图标
                </li>
                <li>
                  点击「Cookie」并清除
                </li>
              </ol>
            </li>
            <li>
              <b>强制刷新缓存</b>
              <ul>
                <li>Windows: <code>Ctrl + F5</code></li>
                <li>macOS: <code>Cmd + Shift + R</code></li>
              </ul>
            </li>
          </ol>
        </FAQItem>

        <hr h="1" my="4" bg-black>

        <HelpAbout />

        <FAQItem title="关于我">
          <div text-left>
            我的个人微信公众号「云游君」，会分享一些生活和写的<a href="https://sponsors.yunyoujun.cn/projects" target="_blank">
              小玩具们
            </a>。

            <a inline-flex py-4 href="https://cdn.yunyoujun.cn/img/about/white-qrcode-and-search.jpg" target="_blank">
              <img src="https://cdn.yunyoujun.cn/img/about/white-qrcode-and-search.jpg">
            </a>
          </div>
          <AboutMe />
        </FAQItem>

        <FAQItem title="致谢">
          <p>
            感谢以下小伙伴为本项目提供的数据支持和 QA ！
          </p>

          <ul mt-2 text-left text-sm>
            <li>
              <a href="https://weibo.com/runny" target="_blank">Runny</a>
            </li>
            <li>
              麒麟
            </li>
            <li>
              晴方啾
            </li>
            <li>
              课代表阿伟
            </li>
          </ul>
        </FAQItem>

        <FAQItem title="赞助者们">
          <div>
            感谢至今以来所有的<a href="https://afdian.net/a/yunyoujun" class="text-purple" target="_blank">赞助者</a>们，你们的支持是我持续维护和开发新项目的动力！
          </div>
          <div pt-2>
            <a href="https://sponsors.yunyoujun.cn" target="_blank">
              <img src="https://sponsors.yunyoujun.cn/sponsors.svg">
            </a>
          </div>
        </FAQItem>
      </div>
    </ion-content>
  </ion-page>
</template>
