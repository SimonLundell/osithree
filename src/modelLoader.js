import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const fileMap = new Map();
const pendingModels = new Map();
const loadingManager = new THREE.LoadingManager();
loadingManager.setURLModifier((url) => {
    const cleanedUrl = cleanPath(url);

    if (fileMap.has(cleanedUrl)) {
        return fileMap.get(cleanedUrl);
    }

    console.warn(`File not found in local map: ${url}`);
    return url;
});

const loader = new GLTFLoader(loadingManager);

const folderInput = document.getElementById('folderInput');
if (folderInput) {
    folderInput.addEventListener('change', (event) => {
        const files = event.target.files;
        let count = 0;

        for (const file of files) {
            const relativePath = cleanPath(file.webkitRelativePath).split('/').slice(1).join('/');
            const blobUrl = URL.createObjectURL(file);

            fileMap.set(relativePath, blobUrl);
            count++;
        }

        document.getElementById('folderName').textContent = `${count} files loaded`;
        console.log(`Indexed ${count} local asset files for LoadingManager.`);
        loadPendingModels();
    });
}

export function loadModelFromOSI(parentObject, modelReferenceString) {
    if (!modelReferenceString) {
        return;
    }

    if (!fileMap.has(cleanPath(modelReferenceString))) {
        pendingModels.set(parentObject, modelReferenceString);
        return;
    }

    loadModel(parentObject, modelReferenceString);
}

function loadPendingModels() {
    for (const [parentObject, modelReferenceString] of pendingModels) {
        if (fileMap.has(cleanPath(modelReferenceString))) {
            pendingModels.delete(parentObject);
            loadModel(parentObject, modelReferenceString);
        }
    }
}

function loadModel(parentObject, modelReferenceString) {
    loader.load(
        modelReferenceString,
        (gltf) => {
            // gltf.scene.rotation.x = Math.PI / 2;
            // gltf.scene.updateMatrixWorld(true);
            // const modelBounds = new THREE.Box3().setFromObject(gltf.scene);
            // if (!modelBounds.isEmpty()) {
            //     const modelCenter = modelBounds.getCenter(new THREE.Vector3());
            //     gltf.scene.position.sub(modelCenter);
            // }
            parentObject.add(gltf.scene);
            console.log('Model loaded and attached successfully from local files to a parent');
        },
        undefined,
        (error) => {
            console.error('An error happened when loading models:', error);
        }
    );
}

function cleanPath(rawPath) {
    if (!rawPath) return '';

    let cleaned = decodeURI(rawPath);
    cleaned = cleaned.replace(/^(\.\/|\/)+/, '');
    cleaned = cleaned.replace(/\\/g, '/');
    return cleaned;
}
