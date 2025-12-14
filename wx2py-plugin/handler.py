"""
微信公众号文章转 PDF 并上传到 OpenList 云盘
整合 local_pdf_converter.py 和 OpenList API
"""
import asyncio
import os
import sys
from pathlib import Path
from typing import Optional, Dict
import requests
import yaml
import io

# 强制设置 stdout/stderr 为 utf-8，解决 Windows 下打印 emoji 报错的问题
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')

# 导入同目录下的 local_pdf_converter
try:
    from local_pdf_converter import wechat_to_pdf_playwright
except ImportError:
    # 如果直接运行，尝试添加路径
    sys.path.append(os.path.dirname(os.path.abspath(__file__)))
    from local_pdf_converter import wechat_to_pdf_playwright


class OpenListUploader:
    """OpenList 云盘上传器"""
    
    def __init__(self, base_url: str, token: str = None, username: str = None, password: str = None, otp_code: str = None):
        """
        初始化上传器
        
        Args:
            base_url: OpenList API 基础 URL，例如 https://fox.oplist.org
            token: JWT 认证 token（可选，如果提供则直接使用）
            username: 用户名（如果未提供 token，则使用账号密码登录）
            password: 密码
            otp_code: OTP 验证码（可选，用于 2FA）
        """
        self.base_url = base_url.rstrip('/')
        self.token = token
        self.username = username
        self.password = password
        self.otp_code = otp_code
        
        # 如果没有提供 token，则尝试登录获取
        if not self.token and self.username and self.password:
            self._refresh_token()
        
        if not self.token:
            raise Exception("必须提供 token 或 username/password")
        
        self.headers = {
            'Authorization': f'Bearer {self.token}'
        }
    
    def _refresh_token(self):
        """刷新 token"""
        login_result = self._login()
        if not login_result["success"]:
            raise Exception(f"登录失败: {login_result.get('error')}")
        self.token = login_result["token"]
        self.headers = {
            'Authorization': f'Bearer {self.token}'
        }
        print(f"✅ Token 刷新成功")
    
    def _login(self) -> Dict:
        """
        使用账号密码登录获取 token
        
        Returns:
            登录结果，包含 token
        """
        url = f"{self.base_url}/api/auth/login"
        
        login_data = {
            "username": self.username,
            "password": self.password
        }
        
        # 如果提供了 OTP 验证码，添加到请求中
        if self.otp_code:
            login_data["otp_code"] = self.otp_code
        
        try:
            print(f"🔐 正在登录: {self.username}")
            response = requests.post(
                url,
                json=login_data,
                timeout=30
            )
            
            if response.status_code == 200:
                result = response.json()
                if result.get('code') == 200:
                    token = result.get('data', {}).get('token')
                    if token:
                        return {
                            "success": True,
                            "token": token
                        }
                    else:
                        return {
                            "success": False,
                            "error": "响应中未找到 token"
                        }
                else:
                    return {
                        "success": False,
                        "error": result.get('message', '登录失败')
                    }
            elif response.status_code == 400:
                return {
                    "success": False,
                    "error": "用户名或密码错误"
                }
            else:
                return {
                    "success": False,
                    "error": f"HTTP {response.status_code}: {response.text[:100]}"
                }
        except Exception as e:
            return {
                "success": False,
                "error": f"登录异常: {str(e)}"
            }
    
    def upload_file(
        self,
        file_path: str,
        remote_path: str = "/",
        as_task: bool = False
    ) -> Dict:
        """
        上传文件到云盘
        
        Args:
            file_path: 本地文件路径
            remote_path: 云盘目标路径，默认为根目录
            as_task: 是否作为后台任务上传（大文件推荐）
        
        Returns:
            上传结果字典
        """
        if not os.path.exists(file_path):
            return {
                "success": False,
                "error": f"文件不存在: {file_path}"
            }
        
        file_name = os.path.basename(file_path)
        file_size = os.path.getsize(file_path)
        
        print(f"📤 开始上传: {file_name} ({file_size / 1024 / 1024:.2f} MB)")
        
        # 尝试上传，如果 token 失效则刷新后重试一次
        for attempt in range(2):
            try:
                result = self._do_upload(file_path, file_name, file_size, remote_path)
                
                # 如果返回 token 失效错误，且有用户名密码，则刷新 token 重试
                if not result["success"] and "token is invalidated" in result.get("error", ""):
                    if attempt == 0 and self.username and self.password:
                        print("⚠️  Token 已失效，正在刷新...")
                        self._refresh_token()
                        continue  # 重试
                
                return result
                
            except Exception as e:
                if attempt == 0 and self.username and self.password and "token" in str(e).lower():
                    print("⚠️  Token 可能失效，正在刷新...")
                    self._refresh_token()
                    continue
                return {
                    "success": False,
                    "error": f"上传异常: {str(e)}"
                }
        
        return {
            "success": False,
            "error": "上传失败（已重试）"
        }
    
    def _do_upload(self, file_path: str, file_name: str, file_size: int, remote_path: str) -> Dict:
        """执行实际的上传操作"""
        try:
            # 使用 form 方式上传
            url = f"{self.base_url}/api/fs/form"
            
            # 构建完整的远程文件路径
            full_remote_path = remote_path.rstrip('/') + '/' + file_name
            
            # URL 编码路径（重要：safe='' 表示所有字符都编码，包括斜杠）
            from urllib.parse import quote
            encoded_path = quote(full_remote_path, safe='/')
            
            # 构建请求头
            headers = {
                'Authorization': self.token,  # 直接使用 token，不加 Bearer
                'File-Path': encoded_path,     # URL 编码的完整路径
                'As-Task': 'false'             # 同步上传
            }
            
            with open(file_path, 'rb') as f:
                files = {
                    'file': (file_name, f, 'application/pdf')
                }
                
                response = requests.put(
                    url,
                    files=files,
                    headers=headers,
                    timeout=300  # 5分钟超时
                )
            
            if response.status_code == 200:
                result = response.json()
                if result.get('code') == 200:
                    return {
                        "success": True,
                        "message": "上传成功",
                        "remote_path": remote_path.rstrip('/') + '/' + file_name,
                        "file_name": file_name,
                        "file_size_mb": round(file_size / 1024 / 1024, 2)
                    }
                else:
                    return {
                        "success": False,
                        "error": f"API 返回错误 (code {result.get('code')}): {result.get('message', '未知错误')}"
                    }
            else:
                return {
                    "success": False,
                    "error": f"HTTP {response.status_code}: {response.text[:200]}"
                }
                
        except Exception as e:
            return {
                "success": False,
                "error": f"上传异常: {str(e)}"
            }
    
    def create_directory(self, path: str) -> Dict:
        """
        创建云盘目录
        
        Args:
            path: 目录路径
        
        Returns:
            创建结果
        """
        url = f"{self.base_url}/api/fs/mkdir"
        
        try:
            response = requests.post(
                url,
                json={"path": path},
                headers=self.headers,
                timeout=30
            )
            
            if response.status_code == 200:
                result = response.json()
                code = result.get('code', 0)
                message = result.get('message', '')
                
                # 200 表示成功，其他可能表示目录已存在等情况
                if code == 200:
                    return {
                        "success": True,
                        "message": message
                    }
                else:
                    # 目录已存在不算失败
                    return {
                        "success": True,
                        "message": message,
                        "warning": f"API 返回 code {code}: {message}"
                    }
            else:
                return {
                    "success": False,
                    "error": f"HTTP {response.status_code}: {response.text[:200]}"
                }
        except Exception as e:
            return {
                "success": False,
                "error": str(e)
            }
    
    def list_directory(self, path: str = "/") -> Dict:
        """
        列出目录内容
        
        Args:
            path: 目录路径
        
        Returns:
            目录内容列表
        """
        url = f"{self.base_url}/api/fs/list"
        
        try:
            response = requests.post(
                url,
                json={"path": path},
                headers=self.headers,
                timeout=30
            )
            
            if response.status_code == 200:
                result = response.json()
                return {
                    "success": result.get('code') == 200,
                    "data": result.get('data', {})
                }
            else:
                return {
                    "success": False,
                    "error": f"HTTP {response.status_code}"
                }
        except Exception as e:
            return {
                "success": False,
                "error": str(e)
            }


async def wechat_to_cloud(
    url: str,
    openlist_config: Dict,
    remote_dir: str = "/wechat_articles",
    keep_local: bool = True,
    local_output_dir: str = "pdfs"
) -> Dict:
    """
    完整流程：微信文章 -> PDF -> 云盘
    
    Args:
        url: 微信公众号文章链接
        openlist_config: OpenList 配置，包含 base_url 和 token
        remote_dir: 云盘目标目录
        keep_local: 是否保留本地文件
        local_output_dir: 本地输出目录
    
    Returns:
        处理结果
    """
    result = {
        "success": True,
        "url": url,
        "steps": []
    }
    
    # 步骤 1: 转换为 PDF
    print("=" * 60)
    print("步骤 1: 转换微信文章为 PDF")
    print("=" * 60)
    
    pdf_result = await wechat_to_pdf_playwright(
        url=url,
        output_path=None,  # 自动生成路径
        headless=True,
        wait_for_images=True
    )
    
    if not pdf_result["success"]:
        result["success"] = False
        result["error"] = f"PDF 转换失败: {pdf_result['error']}"
        return result
    
    pdf_path = pdf_result["pdf_path"]
    result["steps"].append({
        "step": "pdf_conversion",
        "success": True,
        "pdf_path": pdf_path,
        "title": pdf_result.get("title"),
        "size_mb": pdf_result.get("file_size_mb")
    })
    
    print(f"✅ PDF 生成成功: {pdf_path}")
    print(f"   文件大小: {pdf_result['file_size_mb']} MB")
    
    # 步骤 2: 上传到云盘
    print("\n" + "=" * 60)
    print("步骤 2: 上传到 OpenList 云盘")
    print("=" * 60)
    
    try:
        uploader = OpenListUploader(
            base_url=openlist_config["base_url"],
            token=openlist_config.get("token"),
            username=openlist_config.get("username"),
            password=openlist_config.get("password"),
            otp_code=openlist_config.get("otp_code")
        )
        
        # 确保远程目录存在
        if remote_dir != "/":
            print(f"📁 创建远程目录: {remote_dir}")
            mkdir_result = uploader.create_directory(remote_dir)
            if mkdir_result["success"]:
                print(f"✅ 目录创建成功")
            else:
                print(f"⚠️  目录可能已存在: {mkdir_result.get('message', '')}")
        
        # 上传文件
        upload_result = uploader.upload_file(
            file_path=pdf_path,
            remote_path=remote_dir
        )
        
        if upload_result["success"]:
            result["steps"].append({
                "step": "cloud_upload",
                "success": True,
                "remote_path": upload_result["remote_path"]
            })
            print(f"✅ 上传成功: {upload_result['remote_path']}")
        else:
            result["success"] = False
            result["steps"].append({
                "step": "cloud_upload",
                "success": False,
                "error": upload_result["error"]
            })
            print(f"❌ 上传失败: {upload_result['error']}")
            
    except Exception as e:
        result["success"] = False
        result["error"] = f"云盘上传异常: {str(e)}"
        print(f"❌ 上传异常: {str(e)}")
    
    # 步骤 3: 清理本地文件（可选）
    if not keep_local and result["success"]:
        print("\n" + "=" * 60)
        print("步骤 3: 清理本地文件")
        print("=" * 60)
        try:
            os.remove(pdf_path)
            print(f"✅ 已删除本地文件: {pdf_path}")
            result["steps"].append({
                "step": "cleanup",
                "success": True
            })
        except Exception as e:
            print(f"⚠️  删除本地文件失败: {str(e)}")
    
    return result


def load_config(config_file: str = "config.yml") -> Dict:
    """
    从配置文件加载 OpenList 配置
    
    Args:
        config_file: 配置文件路径
    
    Returns:
        配置字典
    """
    try:
        with open(config_file, 'r', encoding='utf-8') as f:
            config = yaml.safe_load(f)
        
        # 检查是否有 openlist 配置
        if 'openlist' not in config:
            print("⚠️  配置文件中未找到 openlist 配置，请添加:")
            print("""
openlist:
  base_url: "https://your-openlist-server.com"
  username: "your-username"
  password: "your-password"
  # otp_code: "123456"  # 可选：如果启用了 2FA
            """)
            return None
        
        return config['openlist']
    
    except FileNotFoundError:
        print(f"❌ 配置文件不存在: {config_file}")
        return None
    except Exception as e:
        print(f"❌ 配置文件解析失败: {str(e)}")
        return None


# 命令行使用
if __name__ == "__main__":
    import argparse
    
    parser = argparse.ArgumentParser(description="微信公众号文章转 PDF 并上传云盘")
    parser.add_argument("url", help="微信公众号文章链接")
    parser.add_argument("--config", default="config.yml", help="配置文件路径")
    parser.add_argument("--remote-dir", default="/谷歌云盘/资料", help="云盘目标目录")
    parser.add_argument("--keep-local", action="store_true", help="保留本地 PDF 文件")
    parser.add_argument("--base-url", help="OpenList 服务器地址（覆盖配置文件）")
    parser.add_argument("--username", help="登录用户名（覆盖配置文件）")
    parser.add_argument("--password", help="登录密码（覆盖配置文件）")
    parser.add_argument("--token", help="JWT Token（覆盖配置文件，直接使用 token 跳过登录）")
    
    args = parser.parse_args()
    
    # 加载配置
    # 获取脚本所在目录
    script_dir = os.path.dirname(os.path.abspath(__file__))
    config_path = os.path.join(script_dir, "config.yml")
    
    if args.base_url:
        # 使用命令行参数
        openlist_config = {
            "base_url": args.base_url
        }
        if args.token:
            openlist_config["token"] = args.token
        elif args.username and args.password:
            openlist_config["username"] = args.username
            openlist_config["password"] = args.password
        else:
            print("❌ 使用 --base-url 时，必须提供 --token 或 --username 和 --password")
            sys.exit(1)
    else:
        # 从配置文件加载
        openlist_config = load_config(config_path)
        if not openlist_config:
            sys.exit(1)
    
    # 执行转换和上传
    print("🚀 微信公众号文章 -> PDF -> 云盘")
    print(f"📄 文章: {args.url}")
    print(f"☁️  目标: {openlist_config['base_url']}{args.remote_dir}")
    print("")
    
    result = asyncio.run(wechat_to_cloud(
        url=args.url,
        openlist_config=openlist_config,
        remote_dir=args.remote_dir,
        keep_local=args.keep_local
    ))
    
    # 输出结果
    print("\n" + "=" * 60)
    print("处理完成")
    print("=" * 60)
    
    if result["success"]:
        print("✅ 全部成功!")
        for step in result["steps"]:
            print(f"   ✓ {step['step']}")
    else:
        print("❌ 处理失败")
        if "error" in result:
            print(f"   错误: {result['error']}")
        for step in result["steps"]:
            if not step.get("success", True):
                print(f"   ✗ {step['step']}: {step.get('error', '')}")
    
    sys.exit(0 if result["success"] else 1)
