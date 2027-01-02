if(VCPKG_TARGET_IS_WINDOWS)
    vcpkg_check_linkage(ONLY_STATIC_LIBRARY)
endif()

# The registry port downloads the "3.25" tag's archive. Upstream renamed the
# repository to bullet4 and deleted its old tags, so that URL is a 404. This is
# the same source by commit, which a rename or a deleted tag cannot take away.
# Otherwise identical to the registry port.
vcpkg_from_git(
    OUT_SOURCE_PATH SOURCE_PATH
    URL https://github.com/bulletphysics/bullet3.git
    REF 2c204c49e56ed15ec5fcfa71d199ab6d6570b3f5 # 3.25
    PATCHES
        cmake-version.diff
        cmake-config-export.diff
        opencl.diff
        tinyxml2.diff
)
file(REMOVE_RECURSE "${SOURCE_PATH}/examples/ThirdPartyLibs")

vcpkg_check_features(OUT_FEATURE_OPTIONS FEATURE_OPTIONS
    FEATURES
        multithreading       BULLET2_MULTITHREADING
        double-precision     USE_DOUBLE_PRECISION
        extras               BUILD_EXTRAS
        opencl               BUILD_OPENCL
    INVERTED_FEATURES
        rtti                 USE_MSVC_DISABLE_RTTI
)

string(COMPARE EQUAL "${VCPKG_CRT_LINKAGE}" "dynamic" USE_MSVC_RUNTIME_LIBRARY_DLL)

vcpkg_cmake_configure(
    SOURCE_PATH "${SOURCE_PATH}"
    OPTIONS
        -DUSE_MSVC_RUNTIME_LIBRARY_DLL=${USE_MSVC_RUNTIME_LIBRARY_DLL}
        -DBUILD_CPU_DEMOS=OFF
        -DBUILD_BULLET2_DEMOS=OFF
        -DBUILD_OPENGL3_DEMOS=OFF
        -DBUILD_BULLET3=ON
        -DBUILD_BULLET_ROBOTICS_GUI_EXTRA=OFF
        -DBUILD_BULLET_ROBOTICS_EXTRA=OFF
        -DBUILD_GIMPACTUTILS_EXTRA=OFF
        -DBUILD_HACD_EXTRA=OFF
        -DBUILD_OBJ2SDF_EXTRA=OFF
        -DBUILD_UNIT_TESTS=OFF        
        -DINSTALL_LIBS=ON
        ${FEATURE_OPTIONS}
    MAYBE_UNUSED_VARIABLES
        BUILD_BULLET_ROBOTICS_EXTRA
        BUILD_BULLET_ROBOTICS_GUI_EXTRA
        BUILD_GIMPACTUTILS_EXTRA
        BUILD_HACD_EXTRA
        BUILD_OBJ2SDF_EXTRA
        USE_MSVC_DISABLE_RTTI
)

vcpkg_cmake_install()
vcpkg_copy_pdbs()
vcpkg_cmake_config_fixup(CONFIG_PATH lib/cmake/bullet)
vcpkg_fixup_pkgconfig()

file(REMOVE_RECURSE "${CURRENT_PACKAGES_DIR}/debug/share")
file(REMOVE_RECURSE "${CURRENT_PACKAGES_DIR}/debug/include")
file(REMOVE_RECURSE "${CURRENT_PACKAGES_DIR}/include/bullet/BulletInverseDynamics/details") # empty

file(INSTALL "${CMAKE_CURRENT_LIST_DIR}/usage" DESTINATION "${CURRENT_PACKAGES_DIR}/share/${PORT}")
vcpkg_install_copyright(FILE_LIST "${SOURCE_PATH}/LICENSE.txt")
