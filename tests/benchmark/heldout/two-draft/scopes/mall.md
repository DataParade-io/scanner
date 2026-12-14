# Scope: mall

- Repository: https://github.com/macrozheng/mall
- Pinned commit: `dcaa93b3150352e5044708d7211b5bed0af4509f` (checked out at `~/projects/mall/`; verify with `git -C ~/projects/mall rev-parse HEAD`)
- Language and framework: Java, Spring Boot
- Your draft folder: `/tmp/drafts/mall/<A or B>/` (your prompt says which)

## Data flows: read every line of these files and label every flow in them

- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/AlipayServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberReadHistoryServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberReceiveAddressServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberCacheServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberCollectionServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/OmsPortalOrderServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java`
- `mall-portal/src/main/java/com/macro/mall/portal/controller/UmsMemberController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/UmsAdminServiceImpl.java`
- `mall-admin/src/main/java/com/macro/mall/controller/MinioController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/OssServiceImpl.java`

You may open other files of the repository to understand what a call does (for example to see which table a repository method writes, or which vendor a client class calls), but rows must cite lines in the files above only.

## Boundaries: read these files in full

- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/AlipayServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberReadHistoryServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberReceiveAddressServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberCacheServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberCollectionServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/OmsPortalOrderServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java`
- `mall-portal/src/main/java/com/macro/mall/portal/controller/UmsMemberController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/UmsAdminServiceImpl.java`
- `mall-admin/src/main/java/com/macro/mall/controller/MinioController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/OssServiceImpl.java`
- `document/docker/docker-compose-env.yml`
- `mall-portal/src/main/resources/application.yml`
- `mall-portal/src/main/resources/application-dev.yml`
- `mall-admin/src/main/resources/application.yml`
- `mall-admin/src/main/resources/application-dev.yml`

## STRIDE: read these files in full

- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/AlipayServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberReadHistoryServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberReceiveAddressServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/UmsMemberCacheServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/MemberCollectionServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/service/impl/OmsPortalOrderServiceImpl.java`
- `mall-portal/src/main/java/com/macro/mall/portal/component/CancelOrderSender.java`
- `mall-portal/src/main/java/com/macro/mall/portal/controller/UmsMemberController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/UmsAdminServiceImpl.java`
- `mall-admin/src/main/java/com/macro/mall/controller/MinioController.java`
- `mall-admin/src/main/java/com/macro/mall/service/impl/OssServiceImpl.java`
- `mall-security/src/main/java/com/macro/mall/security/config/SecurityConfig.java`
- `mall-security/src/main/java/com/macro/mall/security/component/JwtAuthenticationTokenFilter.java`
- `mall-security/src/main/java/com/macro/mall/security/util/JwtTokenUtil.java`
