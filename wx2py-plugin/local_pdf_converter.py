"""
本地微信公众号文章转 PDF
使用 Playwright 实现高质量 PDF 转换
"""
import asyncio
import os
import re
import time
from typing import Optional, Dict
from pathlib import Path


async def wechat_to_pdf_playwright(
    url: str,
    output_path: Optional[str] = None,
    headless: bool = True,
    wait_for_images: bool = True
) -> Dict[str, any]:
    """
    使用 Playwright 将微信公众号文章转换为 PDF
    
    Args:
        url: 微信公众号文章链接
        output_path: PDF 保存路径，如果为 None 则自动生成
        headless: 是否使用无头模式，默认 True
        wait_for_images: 是否等待图片加载完成，默认 True
    
    Returns:
        包含 PDF 路径和元信息的字典
    """
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        return {
            "success": False,
            "error": "请先安装 playwright: pip install playwright && playwright install chromium"
        }
    
    try:
        async with async_playwright() as p:
            # 启动浏览器
            browser = await p.chromium.launch(headless=headless)
            context = await browser.new_context(
                viewport={'width': 1920, 'height': 1080},
                user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            )
            page = await context.new_page()
            
            # 访问文章页面
            print(f"📄 正在加载文章: {url}")
            await page.goto(url, wait_until='domcontentloaded', timeout=30000)
            
            # 等待主要内容加载
            await page.wait_for_selector('#js_content', timeout=10000)
            
            # 提取标题作为文件名
            title = await page.locator('#activity-name').text_content() if await page.locator('#activity-name').count() > 0 else None
            if not title:
                title = f"wechat_article_{int(time.time())}"
            
            # 清理文件名：移除非法字符、换行符、多余空格
            safe_title = title.strip()  # 去除首尾空格
            safe_title = re.sub(r'[\r\n\t]+', ' ', safe_title)  # 替换换行符和制表符为空格
            safe_title = re.sub(r'\s+', ' ', safe_title)  # 合并多个空格为一个
            safe_title = re.sub(r'[\\/*?:"<>|]', '', safe_title)  # 移除非法字符
            safe_title = safe_title[:100]  # 限制长度
            
            # 确定输出路径
            if output_path is None:
                output_dir = Path("pdfs")
                output_dir.mkdir(exist_ok=True)
                output_path = str(output_dir / f"{safe_title}.pdf")
            
            # 等待图片加载
            if wait_for_images:
                print("🖼️  等待图片加载...")
                await page.wait_for_timeout(2000)  # 等待 2 秒让图片加载
                
                # 等待所有图片加载完成
                await page.evaluate("""
                    () => {
                        return Promise.all(
                            Array.from(document.images)
                                .filter(img => !img.complete)
                                .map(img => new Promise(resolve => {
                                    img.onload = img.onerror = resolve;
                                }))
                        );
                    }
                """)
            
            # 滚动页面确保懒加载图片都加载
            print("📜 滚动加载内容...")
            await page.evaluate("""
                async () => {
                    await new Promise((resolve) => {
                        let totalHeight = 0;
                        const distance = 100;
                        const timer = setInterval(() => {
                            const scrollHeight = document.body.scrollHeight;
                            window.scrollBy(0, distance);
                            totalHeight += distance;
                            
                            if(totalHeight >= scrollHeight){
                                clearInterval(timer);
                                resolve();
                            }
                        }, 100);
                    });
                }
            """)
            
            # 回到顶部
            await page.evaluate("window.scrollTo(0, 0)")
            await page.wait_for_timeout(500)
            
            # 生成 PDF
            print(f"📕 生成 PDF: {output_path}")
            await page.pdf(
                path=output_path,
                format='A4',
                print_background=True,
                margin={
                    'top': '20px',
                    'right': '20px',
                    'bottom': '20px',
                    'left': '20px'
                }
            )
            
            # 关闭浏览器
            await browser.close()
            
            # 获取文件大小
            file_size = os.path.getsize(output_path)
            
            return {
                "success": True,
                "pdf_path": output_path,
                "title": title,
                "file_size": file_size,
                "file_size_mb": round(file_size / 1024 / 1024, 2)
            }
            
    except Exception as e:
        return {
            "success": False,
            "error": str(e)
        }


async def wechat_to_pdf_with_markdown(
    url: str,
    output_dir: Optional[str] = None,
    headless: bool = True
) -> Dict[str, any]:
    """
    同时生成 Markdown 和 PDF
    
    Args:
        url: 微信公众号文章链接
        output_dir: 输出目录，如果为 None 则使用当前目录的 output 文件夹
        headless: 是否使用无头模式
    
    Returns:
        包含 Markdown 路径和 PDF 路径的字典
    """
    from md import wechat_article_to_notion
    
    # 设置输出目录
    if output_dir is None:
        output_dir = "output"
    
    Path(output_dir).mkdir(exist_ok=True)
    
    result = {
        "success": True,
        "url": url,
        "markdown_path": None,
        "pdf_path": None,
        "errors": []
    }
    
    try:
        # 1. 生成 Notion 格式数据（内部会获取 HTML）
        print("📝 转换为 Notion 格式...")
        notion_result = wechat_article_to_notion(
            url=url,
            download_img=False,
            add_metadata=True
        )
        
        title = notion_result.get("title", f"article_{int(time.time())}")
        safe_title = re.sub(r'[\\/*?:"<>|]', "", title)[:100]
        
        # 保存为 JSON（Notion blocks）
        import json
        json_path = os.path.join(output_dir, f"{safe_title}_notion.json")
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(notion_result["notion_blocks"], f, ensure_ascii=False, indent=2)
        
        result["notion_path"] = json_path
        
    except Exception as e:
        result["errors"].append(f"Notion 转换失败: {str(e)}")
    
    try:
        # 2. 生成 PDF
        print("\n📕 生成 PDF...")
        pdf_result = await wechat_to_pdf_playwright(
            url=url,
            output_path=os.path.join(output_dir, f"{safe_title}.pdf"),
            headless=headless
        )
        
        if pdf_result["success"]:
            result["pdf_path"] = pdf_result["pdf_path"]
            result["pdf_size_mb"] = pdf_result["file_size_mb"]
        else:
            result["errors"].append(f"PDF 转换失败: {pdf_result['error']}")
            result["success"] = False
            
    except Exception as e:
        result["errors"].append(f"PDF 生成失败: {str(e)}")
        result["success"] = False
    
    return result


def wechat_to_pdf_sync(url: str, output_path: Optional[str] = None) -> Dict:
    """
    同步版本的 PDF 转换（方便直接调用）
    
    Args:
        url: 微信公众号文章链接
        output_path: PDF 保存路径
    
    Returns:
        转换结果
    """
    return asyncio.run(wechat_to_pdf_playwright(url, output_path))


# 测试代码
if __name__ == "__main__":
    import sys
    
    # 使用示例
    test_url = "https://mp.weixin.qq.com/s/xxx"  # 替换为真实文章 URL
    
    if len(sys.argv) > 1:
        test_url = sys.argv[1]
    
    print("=" * 60)
    print("微信公众号文章本地 PDF 转换")
    print("=" * 60)
    print(f"\n文章 URL: {test_url}\n")
    
    # 方式 1: 仅转 PDF
    print("方式 1: 仅转 PDF")
    result = wechat_to_pdf_sync(test_url)
    
    if result["success"]:
        print(f"✅ 成功!")
        print(f"   PDF 路径: {result['pdf_path']}")
        print(f"   文件大小: {result['file_size_mb']} MB")
    else:
        print(f"❌ 失败: {result['error']}")
    
    # 方式 2: PDF + Notion 格式
    print("\n方式 2: PDF + Notion 格式")
    result2 = asyncio.run(wechat_to_pdf_with_markdown(test_url))
    
    if result2["success"]:
        print(f"✅ 成功!")
        if result2.get("notion_path"):
            print(f"   Notion: {result2['notion_path']}")
        if result2.get("pdf_path"):
            print(f"   PDF: {result2['pdf_path']}")
    else:
        print(f"❌ 失败")
        for error in result2.get("errors", []):
            print(f"   - {error}")
